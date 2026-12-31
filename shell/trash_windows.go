//go:build windows

package main

import (
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"unsafe"
)

type shFileOp struct {
	hwnd    uintptr
	fn      uint32
	from    *uint16
	to      *uint16
	flags   uint16
	aborted int32
	names   uintptr
	title   *uint16
}

// Trash 把檔案或資料夾丟進資源回收筒；不能放回收筒的位置，Windows 會先跳出警告詢問。
func (u *winUI) Trash(paths []string) error {
	const (
		foDelete          = 3
		fofSilent         = 0x4
		fofNoConfirmation = 0x10
		fofAllowUndo      = 0x40
		fofNoErrorUI      = 0x400
		fofWantNukeWarn   = 0x4000
	)
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	ole := syscall.NewLazyDLL("ole32.dll")
	if hr, _, _ := ole.NewProc("CoInitializeEx").Call(0, 2); int32(hr) >= 0 {
		defer ole.NewProc("CoUninitialize").Call()
	}
	var from []uint16
	for _, p := range paths {
		x, err := syscall.UTF16FromString(p)
		if err != nil {
			return err
		}
		from = append(from, x...)
	}
	from = append(from, 0)
	op := shFileOp{hwnd: u.hwnd, fn: foDelete, from: &from[0], flags: fofSilent | fofNoConfirmation | fofAllowUndo | fofNoErrorUI | fofWantNukeWarn}
	rc, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("SHFileOperationW").Call(uintptr(unsafe.Pointer(&op)))
	runtime.KeepAlive(from)
	if op.aborted != 0 {
		return errors.New("已取消刪除")
	}
	if rc != 0 {
		return fmt.Errorf("無法刪除，檔案可能正被 Word 或其他程式開著（代碼 %d）", rc)
	}
	return nil
}
