package transfer

import "testing"

func TestOperationLocksRejectConcurrentAndRelease(t *testing.T) {
	var locks operationLocks
	unlock, ok := locks.tryLock("upload-1")
	if !ok {
		t.Fatal("first lock rejected")
	}
	if _, duplicate := locks.tryLock("upload-1"); duplicate {
		t.Fatal("concurrent lock accepted")
	}
	unlock()
	unlock2, ok := locks.tryLock("upload-1")
	if !ok {
		t.Fatal("released lock not reusable")
	}
	unlock2()
}
