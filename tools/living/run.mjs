import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validate, score } from "./evaluate.mjs";

function predict(messages,money=false) {
  const proc = spawnSync("cargo", ["run","--offline","--quiet","--locked","--manifest-path",
    fileURLToPath(new URL("Cargo.toml",import.meta.url)), "--", money ? "money" : "route"], {
      input:messages.map(row=>JSON.stringify(row)).join("\n"), encoding:"utf8",
      stdio:["pipe","pipe","inherit"], maxBuffer:16*1024*1024,
    });
  if (proc.status !== 0) throw new Error("Rust evaluation failed. Check cargo and cached dependencies.");
  return proc.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
}

async function run() {
  const [mode, path, cloud] = process.argv.slice(2);
  if (!["check","dev","eval","money"].includes(mode) || !path || (cloud && !["gpt","gemma"].includes(cloud)))
    throw new Error("Usage: node tools/living/run.mjs check|dev|eval|money data.jsonl [gpt|gemma]");
  const rows = readFileSync(path,"utf8").replace(/^\uFEFF/,"").trim().split(/\r?\n/).map((line,i)=>{
    try { return JSON.parse(line); } catch { throw new Error("Invalid JSON at line " + (i+1)); }
  });
  if (mode === "money") {
    if (cloud) throw new Error("Money evaluation is offline only.");
    const forms = new Set();
    for (const row of rows) {
      if (typeof row?.text !== "string" || !row.text.trim() || !Number.isSafeInteger(row.vnd) || row.vnd <= 0)
        throw new Error("Each money row needs text and a positive integer vnd.");
      forms.add(row.text.normalize("NFC").toLowerCase().trim().replace(/\d+/g,"#"));
    }
    if (forms.size < 100 || forms.size !== rows.length)
      throw new Error("Provide at least 100 distinct money forms, excluding numeric substitutions.");
    const amounts = predict(rows.map(row=>[row.text]),true);
    const matched = amounts.filter((amount,i)=>amount===rows[i].vnd).length;
    const pass = matched * 100 >= rows.length * 99;
    if (!pass) process.exitCode = 1;
    return {matched, total:rows.length, percent:100*matched/rows.length, pass};
  }
  validate(rows);
  if (mode !== "dev") {
    const examples = readFileSync(new URL("examples.ndjson",import.meta.url),"utf8").trim().split(/\r?\n/).map(line=>JSON.parse(line));
    validate([...rows, ...examples.map(row=>({...row,id:"internal-example-"+row.id}))],true);
  }
  const input = ({messages,state})=>state === undefined ? messages : {messages,state};
  if (mode === "check") {
    const snapshots = rows.filter(row=>row.state !== undefined);
    if (snapshots.length) predict(snapshots.map(input));
    return {validated: rows.length};
  }
  const cases = rows.filter(row=>row.split === mode);
  validate(cases);
  const predictions = predict(cases.map(input));
  const summary = {split:mode, rust:score(cases,predictions), filtered:predictions.filter(p=>!p.candidate).length};
  const exact = results => results.filter((p,i) => {
    const expected = cases[i].expected;
    return p && p.source === expected.source && p.action === expected.action && p.scenario === expected.scenario;
  }).length;
  summary.rust.exact = exact(predictions);
  const {routing, openBudget, compare} = await import("./cloud.mjs");
  summary.routing = routing(cases,predictions);
  if (cloud) {
    const db = openBudget(fileURLToPath(new URL("usage.sqlite",import.meta.url)));
    try {
      const result = await compare(cases,predictions,cloud,db,process.env);
      summary.cloud = result.stats.invalid
        ? {...result.stats, decided:cases.length-result.stats.invalid, exact:exact(result.predictions), pass:false}
        : {...result.stats, exact:exact(result.predictions), ...score(cases,result.predictions)};
    } finally { db.close(); }
  }
  if (mode === "eval" && !(summary.cloud ?? summary.rust).pass) process.exitCode = 1;
  return summary;
}

run().then(summary=>console.log(JSON.stringify(summary,null,2))).catch(error=>{
  console.error(error.message);
  process.exitCode=2;
});
