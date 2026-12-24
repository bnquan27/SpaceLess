use std::slice;

const N: usize = 32;
static mut INPUT: [[f32; 1058]; N] = [[0.; 1058]; N];

#[no_mangle]
pub fn input() -> *mut f32 {
    (&raw mut INPUT).cast()
}

fn take<'a>(w: &mut &'a [f32], count: usize) -> &'a [f32] {
    let (head, tail) = w.split_at(count);
    *w = tail;
    head
}

fn linear<const M: usize>(x: &[f32], weights: &[f32]) -> [f32; M] {
    let (matrix, bias) = weights.split_at(M * x.len());
    let mut y: [f32; M] = bias.try_into().unwrap();
    for (&value, row) in x.iter().zip(matrix.chunks_exact(M)) {
        for k in 0..M {
            y[k] += row[k] * value;
        }
    }
    y
}

fn norm(x: &[f32; 128], weights: &[f32]) -> [f32; 128] {
    let mean = x.iter().sum::<f32>() / 128.;
    let variance = x.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / 128.;
    let scale = (variance + 1e-5).sqrt().recip();
    std::array::from_fn(|i| (x[i] - mean) * scale * weights[i] + weights[128 + i])
}

fn attention(qkv: &[[f32; 384]], query: usize) -> [f32; 128] {
    let mut y = [0.; 128];
    for h in (0..128).step_by(32) {
        let mut scores = [0.; N];
        let mut max = f32::NEG_INFINITY;
        for (j, row) in qkv.iter().enumerate() {
            let dot = (h..h + 32)
                .map(|i| qkv[query][i] * row[128 + i])
                .sum::<f32>();
            scores[j] = dot / 32_f32.sqrt();
            max = max.max(scores[j]);
        }
        let mut total = 0.;
        for (j, row) in qkv.iter().enumerate() {
            let a = (scores[j] - max).exp();
            total += a;
            for i in h..h + 32 {
                y[i] += a * row[i + 256];
            }
        }
        for v in &mut y[h..h + 32] {
            *v /= total;
        }
    }
    y
}

#[repr(align(4))]
struct Aligned<const L: usize>([u8; L]);
const BYTES: usize = include_bytes!("target/weights.bin").len();
static DATA: Aligned<BYTES> = Aligned(*include_bytes!("target/weights.bin"));

#[no_mangle]
pub fn weights() -> *const u8 {
    DATA.0.as_ptr()
}

#[no_mangle]
pub fn encode(n: usize) {
    assert!((1..=N).contains(&n));
    let mut w = unsafe { slice::from_raw_parts(weights().cast::<f32>(), BYTES / 4) };
    let data = unsafe { slice::from_raw_parts_mut(input().cast::<[f32; 1058]>(), n) };
    let start = take(&mut w, 1055 * 128);
    let metadata = take(&mut w, 22 * 128);
    let mut hidden = [[0.; 128]; N];
    for (x, y) in data.iter().zip(hidden.iter_mut()) {
        *y = linear(&x[..1054], start);
        for (j, offset) in [0, 12, 16, 20].into_iter().enumerate() {
            let p = (offset + x[1054 + j] as usize) * 128;
            for i in 0..128 {
                y[i] += metadata[p + i] * 0.5;
            }
        }
    }
    for layer in 0..2 {
        let projection = take(&mut w, 129 * 384);
        let out = take(&mut w, 129 * 128);
        let first = take(&mut w, 129 * 512);
        let second = take(&mut w, 513 * 128);
        let a = take(&mut w, 256);
        let b = take(&mut w, 256);
        let mut qkv = [[0.; 384]; N];
        for j in 0..n {
            qkv[j] = linear(&norm(&hidden[j], a), projection);
        }
        for j in 0..if layer == 0 { n } else { 1 } {
            let x = &mut hidden[j];
            let skip = linear::<128>(&attention(&qkv[..n], j), out);
            for i in 0..128 {
                x[i] += skip[i];
            }
            let mut ff = linear::<512>(&norm(x, b), first);
            for z in &mut ff {
                *z *= 0.5 * (1. + (0.79788456 * (*z + 0.044715 * z.powi(3))).tanh());
            }
            let skip = linear::<128>(&ff, second);
            for i in 0..128 {
                x[i] += skip[i];
            }
        }
    }
    let output = linear::<10>(&norm(&hidden[0], take(&mut w, 256)), take(&mut w, 1290));
    data[0][..10].copy_from_slice(&output);
}
