// Package cryptostore implements the version 1 envelope format in specification §5.
package cryptostore

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"os"

	"gopkg.in/yaml.v3"
)

type Keyring struct {
	Active  string            `yaml:"active_key_id"`
	Encoded map[string]string `yaml:"keys"`
	keys    map[string][]byte
	aeads   map[string]cipher.AEAD
}

func Load(path string) (*Keyring, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, errors.New("cannot open key configuration")
	}
	defer f.Close()
	var k Keyring
	d := yaml.NewDecoder(f)
	d.KnownFields(true)
	if d.Decode(&k) != nil {
		return nil, errors.New("invalid key configuration")
	}
	k.keys = make(map[string][]byte)
	k.aeads = make(map[string]cipher.AEAD)
	for id, value := range k.Encoded {
		key, err := base64.StdEncoding.DecodeString(value)
		if err != nil || len(key) != 32 || id == "" {
			return nil, errors.New("invalid master key")
		}
		block, err := aes.NewCipher(key)
		if err != nil {
			return nil, errors.New("invalid master key")
		}
		aead, err := cipher.NewGCM(block)
		if err != nil {
			return nil, errors.New("invalid master key")
		}
		k.keys[id] = key
		k.aeads[id] = aead
	}
	if _, ok := k.keys[k.Active]; !ok {
		return nil, errors.New("active master key missing")
	}
	k.Encoded = nil
	return &k, nil
}
func Random(n int) []byte {
	b := make([]byte, n)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		panic("secure random source unavailable")
	}
	return b
}
func aad(id string) []byte { return []byte("media-storage:dek:v1:" + id) }
func (k *Keyring) Wrap(id string, dek []byte) (string, []byte, []byte, error) {
	if len(dek) != 32 {
		return "", nil, nil, errors.New("invalid DEK length")
	}
	gcm, ok := k.aeads[k.Active]
	if !ok {
		return "", nil, nil, errors.New("active key unavailable")
	}
	nonce := Random(gcm.NonceSize())
	return k.Active, gcm.Seal(nil, nonce, dek, aad(id)), nonce, nil
}
func (k *Keyring) Unwrap(id, keyID string, wrapped, nonce []byte) ([]byte, error) {
	gcm, ok := k.aeads[keyID]
	if !ok {
		return nil, errors.New("master key unavailable")
	}
	if len(nonce) != gcm.NonceSize() {
		return nil, errors.New("invalid wrap nonce")
	}
	if len(wrapped) != 32+gcm.Overhead() {
		return nil, errors.New("DEK unwrap failed")
	}
	dek, err := gcm.Open(nil, nonce, wrapped, aad(id))
	if err != nil || len(dek) != 32 {
		clear(dek)
		return nil, errors.New("DEK unwrap failed")
	}
	return dek, nil
}
func newAEAD(dek []byte) (cipher.AEAD, error) {
	if len(dek) != 32 {
		return nil, errors.New("invalid DEK length")
	}
	block, err := aes.NewCipher(dek)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// Seal encrypts a small payload such as an upload part with a fresh nonce.
func Seal(dek, nonce, plaintext, additional []byte) ([]byte, error) {
	aead, err := newAEAD(dek)
	if err != nil {
		return nil, err
	}
	if len(nonce) != aead.NonceSize() {
		return nil, errors.New("invalid data nonce")
	}
	return aead.Seal(nil, nonce, plaintext, additional), nil
}

// Open authenticates and decrypts a payload sealed by Seal.
func Open(dek, nonce, ciphertext, additional []byte) ([]byte, error) {
	aead, err := newAEAD(dek)
	if err != nil {
		return nil, err
	}
	if len(nonce) != aead.NonceSize() {
		return nil, errors.New("invalid data nonce")
	}
	return aead.Open(nil, nonce, ciphertext, additional)
}
func Stream(dek, prefix []byte, offset int64) (cipher.Stream, error) {
	if len(dek) != 32 || len(prefix) != 8 || offset < 0 {
		return nil, errors.New("invalid CTR parameters")
	}
	block, err := aes.NewCipher(dek)
	if err != nil {
		return nil, err
	}
	counter := make([]byte, 16)
	copy(counter, prefix)
	binary.BigEndian.PutUint64(counter[8:], uint64(offset/16))
	stream := cipher.NewCTR(block, counter)
	skip := make([]byte, offset%16)
	stream.XORKeyStream(skip, skip)
	return stream, nil
}
