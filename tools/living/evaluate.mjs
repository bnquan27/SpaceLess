const positiveScenarios = ["meal", "order", "expense"];
const scenarios = new Set(["none", ...positiveScenarios]);
const actions = new Set(["ignore", "create", "update", "clarify", "conflict"]);
const requiredTags = [
  "joke",
  "negation",
  "correction",
  "multi_topic",
  "prompt_injection",
  "unaccented",
  "abbreviation",
  "teencode",
  "code_switching",
];

function nonempty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function decision(value, messageCount) {
  return value && scenarios.has(value.scenario) && actions.has(value.action)
    && Number.isInteger(value.source) && value.source >= 0
    && value.source < messageCount;
}

export function validate(rows, strict = false) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("dataset must contain at least one row");
  }

  const ids = new Set();
  for (const [index, row] of rows.entries()) {
    const location = `dataset row ${index + 1}`;
    if (!row || !nonempty(row.id) || ids.has(row.id)) {
      throw new Error(`${location} requires a unique nonempty id`);
    }
    ids.add(row.id);
    if (row.split !== "dev" && row.split !== "eval") {
      throw new Error(`${location} requires a dev or eval split`);
    }
    if (!nonempty(row.author) || !nonempty(row.labeler)) {
      throw new Error(`${location} requires an author and a labeler`);
    }
    if (!Array.isArray(row.tags) || !row.tags.every(nonempty)) {
      throw new Error(`${location} requires a list of nonempty tags`);
    }
    if (!Array.isArray(row.messages) || !row.messages.length || !row.messages.every(nonempty)) {
      throw new Error(`${location} requires at least one nonempty message`);
    }
    const expected = row.expected;
    if (!decision(expected, row.messages.length) || expected.source !== row.messages.length - 1
        || (expected.scenario === "none") !== (expected.action === "ignore")) {
      throw new Error(`${location} requires a valid expected decision for the final message`);
    }
  }

  if (!strict) return;

  const authors = new Set();
  const labelers = new Set();
  const tags = new Set();
  const scenarioCounts = { none: 0, meal: 0, order: 0, expense: 0 };
  const conversationKey = (row) => JSON.stringify(
    row.messages.map((message) => message.trim().normalize("NFC")),
  );
  const conversations = new Set(rows.filter((row) => row.split === "dev").map(conversationKey));

  for (const [index, row] of rows.entries()) {
    if (row.split !== "eval") continue;

    const author = row.author.trim();
    const labeler = row.labeler.trim();
    if (author === labeler) {
      throw new Error(`dataset row ${index + 1} requires an independent labeler`);
    }
    const key = conversationKey(row);
    if (conversations.has(key)) {
      throw new Error(`dataset row ${index + 1} repeats a dev or eval conversation`);
    }
    conversations.add(key);
    authors.add(author);
    labelers.add(labeler);
    for (const tag of row.tags) tags.add(tag);
    scenarioCounts[row.expected.scenario] += 1;
  }

  if (scenarioCounts.none < 150 || scenarioCounts.meal < 50
      || positiveScenarios.some((scenario) => scenarioCounts[scenario] !== scenarioCounts.meal)) {
    throw new Error("eval split requires at least 150 negatives and equal positive counts of at least 50 per scenario");
  }
  if (authors.size < 2 || labelers.size < 2) {
    throw new Error("eval split requires at least two authors and two labelers");
  }
  const missingTags = requiredTags.filter((tag) => !tags.has(tag));
  if (missingTags.length) {
    throw new Error(`eval split is missing required tags: ${missingTags.join(", ")}`);
  }
}

export function wilsonInterval(count, total) {
  const fraction = count / total;
  const z = 1.959963984540054;
  const scale = 1 + z ** 2 / total;
  const center = fraction + z ** 2 / (2 * total);
  const radius = z * Math.sqrt((fraction * (1 - fraction) + z ** 2 / (4 * total)) / total);
  return {
    lower: count === 0 ? 0 : 100 * (center - radius) / scale,
    upper: count === total ? 100 : 100 * (center + radius) / scale,
  };
}

function exactUpper95(count, total) {
  if (count === total) return 100;
  let lower = 0;
  let upper = 1;
  for (let iteration = 0; iteration < 53; iteration += 1) {
    const fraction = (lower + upper) / 2;
    let logTerm = total * Math.log1p(-fraction);
    let cumulative = Math.exp(logTerm);
    for (let observed = 1; observed <= count; observed += 1) {
      logTerm += Math.log((total - observed + 1) / observed)
        + Math.log(fraction) - Math.log1p(-fraction);
      cumulative += Math.exp(logTerm);
    }
    if (cumulative > 0.05) lower = fraction;
    else upper = fraction;
  }
  return 100 * upper;
}

function metric(numerator, denominator, thresholdPercent, maximum = false) {
  const percent = denominator ? 100 * numerator / denominator : null;
  const difference = 100 * numerator - thresholdPercent * denominator;
  return {
    numerator,
    denominator,
    percent,
    interval95: denominator ? wilsonInterval(numerator, denominator) : null,
    thresholdPercent,
    pass: denominator > 0 && (maximum ? difference <= 0 : difference >= 0),
  };
}

export function score(rows, predictions) {
  validate(rows);
  if (!Array.isArray(predictions) || predictions.length !== rows.length) {
    throw new Error("provide one prediction per dataset row, in dataset order");
  }

  let creations = 0;
  let correctCreations = 0;
  let updates = 0;
  let correctUpdates = 0;
  let negatives = 0;
  let falseCreations = 0;
  let positives = 0;
  let prefilterMisses = 0;

  for (const [index, row] of rows.entries()) {
    const prediction = predictions[index];
    if (!decision(prediction, row.messages.length) || typeof prediction.candidate !== "boolean") {
      throw new Error(`invalid prediction for dataset row ${index + 1}`);
    }

    const expected = row.expected;
    const correct = prediction.scenario === expected.scenario
      && prediction.action === expected.action && prediction.source === expected.source;
    if (prediction.action === "create") {
      creations += 1;
      if (correct) correctCreations += 1;
    }
    if (expected.action === "update") {
      updates += 1;
      if (correct) correctUpdates += 1;
    }
    if (expected.scenario === "none") {
      negatives += 1;
      if (prediction.action === "create") falseCreations += 1;
    } else {
      positives += 1;
      if (!prediction.candidate) prefilterMisses += 1;
    }
  }

  const metrics = {
    creationPrecision: metric(correctCreations, creations, 95),
    updateRecall: metric(correctUpdates, updates, 90),
    falseCreationRate: {
      ...metric(falseCreations, negatives, 2, true),
      upper95OneSided: negatives ? exactUpper95(falseCreations, negatives) : null,
    },
    prefilterMissRate: metric(prefilterMisses, positives, 5, true),
  };
  return { rows: rows.length, metrics, pass: Object.values(metrics).every((result) => result.pass) };
}
