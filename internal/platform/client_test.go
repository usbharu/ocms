package platform

import "testing"

func TestClientTransportReusesManyIdleConnections(t *testing.T) {
	transport := newClientTransport()
	if transport.MaxIdleConnsPerHost < 16 {
		t.Fatalf("MaxIdleConnsPerHost too small: %d", transport.MaxIdleConnsPerHost)
	}
	if transport.MaxIdleConns < transport.MaxIdleConnsPerHost {
		t.Fatal("idle pool smaller than per-host limit")
	}
	if transport.IdleConnTimeout == 0 {
		t.Fatal("idle timeout not configured")
	}
}
