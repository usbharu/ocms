package platform

import "testing"

func TestDBPoolConfigUsesBoundedExplicitDefaults(t *testing.T) {
	t.Setenv("DB_MAX_CONNS", "")
	t.Setenv("DB_MIN_CONNS", "")
	cfg, err := DBPoolConfig("postgres://user:pass@localhost:5432/ocms?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MaxConns != 16 || cfg.MinConns != 2 {
		t.Fatalf("unexpected pool defaults max=%d min=%d", cfg.MaxConns, cfg.MinConns)
	}
	if cfg.MaxConnLifetime == 0 || cfg.MaxConnIdleTime == 0 || cfg.HealthCheckPeriod == 0 {
		t.Fatal("pool lifecycle settings not set")
	}
	t.Setenv("DB_MAX_CONNS", "32")
	t.Setenv("DB_MIN_CONNS", "4")
	cfg, err = DBPoolConfig("postgres://user:pass@localhost:5432/ocms?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MaxConns != 32 || cfg.MinConns != 4 {
		t.Fatalf("environment overrides ignored max=%d min=%d", cfg.MaxConns, cfg.MinConns)
	}
	t.Setenv("DB_MAX_CONNS", "2")
	t.Setenv("DB_MIN_CONNS", "8")
	cfg, err = DBPoolConfig("postgres://user:pass@localhost:5432/ocms?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MaxConns != 2 || cfg.MinConns != 2 {
		t.Fatalf("min exceeds max max=%d min=%d", cfg.MaxConns, cfg.MinConns)
	}
	if _, err := DBPoolConfig("://"); err == nil {
		t.Fatal("invalid URL accepted")
	}
}
