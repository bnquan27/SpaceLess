use std::sync::LazyLock;

const TAPS: usize = 97;
const FACTOR: usize = 3;
const CUTOFF: f32 = 6800. / 48000.;

static FILTER: LazyLock<[f32; TAPS]> = LazyLock::new(|| {
    use std::f32::consts::PI;
    let mut taps = std::array::from_fn(|i| {
        let phase = 2. * PI * i as f32 / (TAPS - 1) as f32;
        let window = 0.42 - 0.5 * phase.cos() + 0.08 * (2. * phase).cos();
        let x = PI * (i as f32 - (TAPS / 2) as f32);
        let sinc = if x == 0. {
            2. * CUTOFF
        } else {
            (2. * CUTOFF * x).sin() / x
        };
        window * sinc
    });
    let gain = taps.iter().sum::<f32>();
    for tap in &mut taps {
        *tap /= gain;
    }
    taps
});

#[derive(Default)]
pub(super) struct Resampler {
    input: Vec<f32>,
}

impl Resampler {
    pub(super) fn reset(&mut self) {
        self.input.clear();
    }

    pub(super) fn convert(&mut self, samples: &[i16]) -> Vec<i16> {
        if self.input.is_empty()
            && let Some(&first) = samples.first()
        {
            self.input.resize(TAPS - FACTOR, first as f32);
        }
        self.input.extend(samples.iter().map(|&x| x as f32));
        let output: Vec<_> = self
            .input
            .windows(TAPS)
            .step_by(FACTOR)
            .map(|frame| {
                frame
                    .iter()
                    .zip(FILTER.iter())
                    .map(|(x, k)| x * k)
                    .sum::<f32>()
                    .round() as i16
            })
            .collect();
        self.input.drain(..output.len() * FACTOR);
        output
    }
}

#[test]
fn conversion_preserves_phase_across_irregular_chunks() {
    let signal: Vec<i16> = (0..1440).map(|i| ((i * 197) % 32768) as i16).collect();
    let expected = Resampler::default().convert(&signal);
    let mut filter = Resampler::default();
    let out: Vec<_> = signal
        .chunks(47)
        .flat_map(|chunk| filter.convert(chunk))
        .collect();
    assert_eq!(out, expected);
    assert_eq!(out.len(), 480);
    filter.reset();
    assert_eq!(filter.convert(&[0; 480]), vec![0; 160]);
}
