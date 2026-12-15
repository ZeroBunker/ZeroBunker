//! Minimal single-page PDF writer for the archive-code sheet ("Salvează ca PDF").
//! Uses the standard Helvetica/Courier fonts, so no font files are embedded; text is
//! transliterated to WinAnsi-safe ASCII.

pub struct Line {
    pub text: String,
    pub size: f32,
    pub mono: bool,
    pub gap_before: f32,
}

fn ascii(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'ă' | 'â' | 'á' | 'à' | 'ä' => 'a',
            'Ă' | 'Â' | 'Á' | 'À' | 'Ä' => 'A',
            'î' | 'í' => 'i',
            'Î' | 'Í' => 'I',
            'ș' | 'ş' => 's',
            'Ș' | 'Ş' => 'S',
            'ț' | 'ţ' => 't',
            'Ț' | 'Ţ' => 'T',
            'é' | 'è' | 'ë' => 'e',
            'ö' | 'ó' => 'o',
            'ü' | 'ú' => 'u',
            '–' | '—' => '-',
            '„' | '”' | '“' => '"',
            '’' | '‘' => '\'',
            '•' => '*',
            '·' => '-',
            c if c.is_ascii() && !c.is_control() => c,
            _ => '?',
        })
        .collect()
}

fn escape(s: &str) -> String {
    ascii(s).replace('\\', "\\\\").replace('(', "\\(").replace(')', "\\)")
}

/// Very small word wrapper (approximate Helvetica widths: 0.5em average).
fn wrap(text: &str, size: f32, width: f32, mono: bool) -> Vec<String> {
    let per_char = if mono { 0.6 } else { 0.5 } * size;
    let max = ((width / per_char) as usize).max(10);
    let mut lines = Vec::new();
    let mut cur = String::new();
    for word in text.split_whitespace() {
        if !cur.is_empty() && cur.len() + 1 + word.len() > max {
            lines.push(std::mem::take(&mut cur));
        }
        if !cur.is_empty() {
            cur.push(' ');
        }
        cur.push_str(word);
    }
    if !cur.is_empty() {
        lines.push(cur);
    }
    lines
}

pub fn render(lines: &[Line]) -> Vec<u8> {
    let (w, h, margin) = (595.0f32, 842.0f32, 56.0f32);
    let mut content = String::new();
    let mut y = h - margin;
    for l in lines {
        y -= l.gap_before;
        for chunk in wrap(&l.text, l.size, w - 2.0 * margin, l.mono) {
            y -= l.size * 1.3;
            let font = if l.mono { "F2" } else { "F1" };
            content.push_str(&format!(
                "BT /{font} {:.1} Tf {:.1} {:.1} Td ({}) Tj ET\n",
                l.size,
                margin,
                y,
                escape(&chunk)
            ));
        }
    }

    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
        format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>"
        ),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string(),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>".to_string(),
        format!("<< /Length {} >>\nstream\n{}endstream", content.len(), content),
    ];
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (i, o) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{}\nendobj\n", i + 1, o).as_bytes());
    }
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
    for off in offsets {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1).as_bytes(),
    );
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn renders_valid_looking_pdf() {
        let pdf = render(&[
            Line { text: "Codul tău de arhivare".into(), size: 12.0, mono: false, gap_before: 0.0 },
            Line { text: "ZB-7F3A-92QD-X4LM-08TR".into(), size: 24.0, mono: true, gap_before: 8.0 },
        ]);
        let s = String::from_utf8_lossy(&pdf);
        assert!(s.starts_with("%PDF-1.4"));
        assert!(s.contains("(Codul tau de arhivare) Tj"));
        assert!(s.contains("(ZB-7F3A-92QD-X4LM-08TR) Tj"));
        assert!(s.trim_end().ends_with("%%EOF"));
    }
}
