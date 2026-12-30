//! Cached sprite palettes. The host passes an RGBA canvas through a bounded
//! staging area. Level zero selects the fielder, one through three the batter.
use std::cell::RefCell;
#[derive(Default)]
struct Image {
    width: usize,
    height: usize,
    rgba: Vec<u8>,
}
thread_local! {static FRAME: RefCell<Image> = RefCell::default();}

#[no_mangle]
pub extern "C" fn pixels(width: usize, height: usize) -> *mut u8 {
    FRAME.with_borrow_mut(|image| {
        if !(1..=4096).contains(&width) || !(1..=4096).contains(&height) {
            *image = Image::default();
            return std::ptr::null_mut();
        }
        image.width = width;
        image.height = height;
        image.rgba.resize(width * height * 4, 0);
        image.rgba.as_mut_ptr()
    })
}

// Canvas ImageData rounds ties to even and clamps each assignment to a byte.
fn byte(x: f64) -> u8 {
    x.round_ties_even() as u8
}
fn fielder(p: &mut [u8], x: usize, y: usize) {
    let fleck = (x / 13 * 13 + y / 13 * 7) % 17;
    let ash = (f64::from(p[0]) * 0.4 + f64::from(p[1]) * 0.6) * if fleck < 3 { 0.16 } else { 0.31 };
    p[0] = byte(ash + if y < 85 { f64::from(p[0]) * 0.39 } else { 0. });
    p[1] = byte(ash * 0.9);
    p[2] = byte(ash * 1.05 + f64::from(p[2]) * 0.08);
    if y > 172 && p[0] < 35 {
        p[0] += 8;
        p[1] += 7;
        p[2] += 13;
    }
}

#[no_mangle]
pub extern "C" fn scorch(level: u32, running: bool) {
    let Some(&base) = [0., 0.17, 0.59, 0.89].get(level as usize) else {
        return;
    };
    FRAME.with_borrow_mut(|image| {
        let width = image.width;
        let sw = width as f64 / if running { 4. } else { 2. };
        let sh = image.height as f64 / if running { 1. } else { 2. };
        for (i, p) in image.rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            if p[3] == 0 {
                continue;
            }
            if level == 0 {
                fielder(p, i % width, i / width);
                continue;
            }
            let x = (i as f64 % sw) / sw;
            let y = ((i / width) as f64 % sh) / sh;
            if y < 0.36 && p[0] > 212 && p[1] > 206 && p[2] > 205 {
                continue;
            }
            let tile = ((x * 35.).floor() * 13. + (y * 36.).floor() * 7.) % 17.;
            let blotch = (x * 21. + y * 14.).sin() + (y * 34. - x * 7.).cos() + tile * 0.055;
            let amount = 0.97_f64.min(
                base + if blotch > 1.38 {
                    0.51
                } else if blotch > 0.9 {
                    0.22
                } else {
                    0.
                },
            );
            let ash = (f64::from(p[0]) * 0.45 + f64::from(p[1]) * 0.45 + f64::from(p[2]) * 0.1)
                * 0.18
                + if tile < 3. { 0. } else { 9. };
            for (channel, scale) in p[..3].iter_mut().zip([1., 0.9, 1.15]) {
                let v = f64::from(*channel);
                *channel = byte(v + (ash * scale - v) * amount);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sprite_bounds_alpha_and_highlights() {
        assert!(pixels(usize::MAX, 1).is_null());
        assert!(!pixels(2, 1).is_null());
        FRAME.with_borrow_mut(|im| {
            im.rgba
                .copy_from_slice(&[255, 255, 255, 255, 55, 44, 33, 0])
        });
        scorch(3, false);
        FRAME.with_borrow(|im| assert_eq!(im.rgba, [255, 255, 255, 255, 55, 44, 33, 0]));
        scorch(0, false);
        FRAME.with_borrow(|im| assert_eq!(im.rgba, [140, 37, 63, 255, 55, 44, 33, 0]));
    }
}
