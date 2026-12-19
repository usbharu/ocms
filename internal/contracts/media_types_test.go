package contracts

import "testing"

func TestMediaMIMEAllowlistRejectsActiveFormats(t *testing.T) {
	for _, mime := range []string{"image/png", "image/jpeg", "image/webp", "video/mp4", "audio/ogg", "application/pdf"} {
		if !ValidMediaMIME(mime) {
			t.Fatalf("supported type rejected: %s", mime)
		}
	}
	for _, mime := range []string{"image/svg+xml", "text/html", "application/javascript", "image/png; charset=utf-8", ""} {
		if ValidMediaMIME(mime) {
			t.Fatalf("unsupported type accepted: %q", mime)
		}
	}
}

func TestMediaMagicMatchesClaimedType(t *testing.T) {
	cases := []struct {
		mime   string
		header string
	}{
		{"image/png", "\x89PNG\r\n\x1a\nrest"},
		{"image/jpeg", "\xff\xd8\xffrest"},
		{"image/webp", "RIFF\x00\x00\x00\x00WEBP"},
		{"image/avif", "\x00\x00\x00\x20ftypavif"},
		{"video/mp4", "\x00\x00\x00\x20ftypisom"},
		{"video/webm", "\x1a\x45\xdf\xa3rest"},
		{"audio/mpeg", "ID3rest"},
		{"audio/ogg", "OggSrest"},
		{"audio/wav", "RIFF\x00\x00\x00\x00WAVE"},
		{"audio/flac", "fLaCrest"},
		{"application/pdf", "%PDF-1.7"},
	}
	for _, tc := range cases {
		if !ValidMediaMagic(tc.mime, []byte(tc.header)) {
			t.Fatalf("valid signature rejected for %s", tc.mime)
		}
	}
	mismatches := []struct {
		mime   string
		header string
	}{
		{"image/png", "<svg xmlns=\"http://www.w3.org/2000/svg\">"},
		{"image/png", "GIF89a"},
		{"application/pdf", "not a pdf"},
		{"image/svg+xml", "<svg/>"},
	}
	for _, tc := range mismatches {
		if ValidMediaMagic(tc.mime, []byte(tc.header)) {
			t.Fatalf("mismatched signature accepted for %s", tc.mime)
		}
	}
}
