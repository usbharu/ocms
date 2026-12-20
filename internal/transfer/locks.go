package transfer

import "sync"

// operationLocks serializes work within one process without holding a database
// connection or advisory lock across S3 or HTTP I/O.
type operationLocks struct {
	mu     sync.Mutex
	locked map[string]struct{}
}

func (l *operationLocks) tryLock(key string) (func(), bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.locked == nil {
		l.locked = make(map[string]struct{})
	}
	if _, busy := l.locked[key]; busy {
		return nil, false
	}
	l.locked[key] = struct{}{}
	return func() {
		l.mu.Lock()
		delete(l.locked, key)
		l.mu.Unlock()
	}, true
}
