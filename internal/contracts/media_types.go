package contracts

import "bytes"

// Supported upload MIME types are explicit so active formats such as SVG are
// never stored or served as same-origin media.
var supportedMediaMIMEs = map[string]struct{}{
	"image/jpeg":      {},
	"image/png":       {},
	"image/webp":      {},
	"image/gif":       {},
	"image/avif":      {},
	"image/bmp":       {},
	"image/tiff":      {},
	"video/mp4":       {},
	"video/webm":      {},
	"video/quicktime": {},
	"audio/mpeg":      {},
	"audio/ogg":       {},
	"audio/opus":      {},
	"audio/wav":       {},
	"audio/x-wav":     {},
	"audio/flac":      {},
	"audio/mp4":       {},
	"audio/x-m4a":     {},
	"audio/aac":       {},
	"audio/webm":      {},
	"application/pdf": {},
}

func ValidMediaMIME(mime string) bool {
	_, ok := supportedMediaMIMEs[mime]
	return ok
}

func isoBMFF(header []byte, brands ...string) bool {
	if len(header) < 12 || !bytes.Equal(header[4:8], []byte("ftyp")) {
		return false
	}
	if len(brands) == 0 {
		return true
	}
	for _, brand := range brands {
		if bytes.Equal(header[8:8+min(len(brand), len(header)-8)], []byte(brand)) {
			return true
		}
	}
	return false
}

// ValidMediaMagic checks the leading bytes against the claimed allowlisted type.
func ValidMediaMagic(mime string, header []byte) bool {
	switch mime {
	case "image/jpeg":
		return bytes.HasPrefix(header, []byte{0xFF, 0xD8, 0xFF})
	case "image/png":
		return bytes.HasPrefix(header, []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A})
	case "image/gif":
		return bytes.HasPrefix(header, []byte("GIF87a")) || bytes.HasPrefix(header, []byte("GIF89a"))
	case "image/webp":
		return len(header) >= 12 && bytes.Equal(header[:4], []byte("RIFF")) && bytes.Equal(header[8:12], []byte("WEBP"))
	case "image/avif":
		return isoBMFF(header, "avif", "avis")
	case "image/bmp":
		return bytes.HasPrefix(header, []byte("BM"))
	case "image/tiff":
		return bytes.HasPrefix(header, []byte{'I', 'I', 42, 0}) || bytes.HasPrefix(header, []byte{'M', 'M', 0, 42})
	case "video/mp4", "video/quicktime", "audio/mp4", "audio/x-m4a":
		return isoBMFF(header)
	case "video/webm", "audio/webm":
		return bytes.HasPrefix(header, []byte{0x1A, 0x45, 0xDF, 0xA3})
	case "audio/mpeg":
		return bytes.HasPrefix(header, []byte("ID3")) || (len(header) >= 2 && header[0] == 0xFF && header[1]&0xE0 == 0xE0)
	case "audio/ogg", "audio/opus":
		return bytes.HasPrefix(header, []byte("OggS"))
	case "audio/wav", "audio/x-wav":
		return len(header) >= 12 && bytes.Equal(header[:4], []byte("RIFF")) && bytes.Equal(header[8:12], []byte("WAVE"))
	case "audio/flac":
		return bytes.HasPrefix(header, []byte("fLaC"))
	case "audio/aac":
		return len(header) >= 2 && header[0] == 0xFF && header[1]&0xF6 == 0xF0
	case "application/pdf":
		return bytes.HasPrefix(header, []byte("%PDF-"))
	default:
		return false
	}
}
