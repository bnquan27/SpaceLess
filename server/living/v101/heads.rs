use std::slice;

#[repr(align(4))]
struct Aligned([u8; 277616]);
static DATA: Aligned = Aligned(*include_bytes!("../target/heads101.bin"));
static mut INPUT: [f32; 1055] = [0.; 1055];

#[no_mangle]
pub fn input() -> *mut f32 {
    (&raw mut INPUT).cast()
}

fn dense<const N: usize>(x: &[f32], weights: &[f32]) -> [f32; N] {
    let (matrix, bias) = weights.split_at(x.len() * N);
    std::array::from_fn(|i| {
        let row = &matrix[i * x.len()..(i + 1) * x.len()];
        row.iter().zip(x).fold(bias[i], |y, (w, v)| y + w * v)
    })
}

#[no_mangle]
pub fn classify() {
    let weights = unsafe { slice::from_raw_parts(DATA.0.as_ptr().cast::<f32>(), DATA.0.len() / 4) };
    let x = unsafe { slice::from_raw_parts_mut(input(), 1055) };
    let h = dense::<64>(x, weights).map(|v| v.max(0.));
    x[..28].copy_from_slice(&dense::<28>(&h, &weights[1056 * 64..]));
}
