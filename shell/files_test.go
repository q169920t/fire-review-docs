//go:build !windows

package main

import (
	"archive/zip"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/text/encoding/traditionalchinese"
)

func TestFileOps(t *testing.T) {
	d := t.TempDir()
	t.Setenv("FIRE_TRASH", filepath.Join(d, "trash"))
	s := &Server{ui: devUI{}}
	s.cfg.Root = filepath.Join(d, "case", "sys")
	c := filepath.Join(d, "case")
	put := func(p, v string) { os.MkdirAll(filepath.Dir(p), 0o755); os.WriteFile(p, []byte(v), 0o644) }
	get := func(p string) string { b, _ := os.ReadFile(p); return string(b) }
	put(filepath.Join(c, "a.txt"), "A")
	put(filepath.Join(c, "圖", "b.txt"), "B")
	put(filepath.Join(c, "out", "a.txt"), "OLD")
	os.MkdirAll(s.cfg.Root, 0o755)

	if _, err := s.rename(fsReq{Path: filepath.Join(c, "a.txt"), Name: "圖"}); err == nil {
		t.Fatal("同名不該蓋掉")
	}
	if _, err := s.rename(fsReq{Path: filepath.Join(c, "a.txt"), Name: `..\x`}); err == nil {
		t.Fatal("不合法名稱")
	}
	req := fsReq{Paths: []string{filepath.Join(c, "a.txt")}, To: filepath.Join(c, "out")}
	if r, err := s.transfer(req, false); err != nil || r.OK || len(r.Conflicts) != 1 || get(filepath.Join(c, "out", "a.txt")) != "OLD" {
		t.Fatal("同名要先問", r, err)
	}
	req.Conflict = "keep"
	if _, err := s.transfer(req, false); err != nil || get(filepath.Join(c, "out", "a (2).txt")) != "A" {
		t.Fatal("兩個都留", err)
	}
	req.Conflict = "replace"
	if _, err := s.transfer(req, true); err != nil || get(filepath.Join(c, "out", "a.txt")) != "A" || exists(filepath.Join(c, "a.txt")) || get(filepath.Join(d, "trash", "a.txt")) != "OLD" {
		t.Fatal("取代時舊檔進回收筒", err)
	}
	if _, err := s.transfer(fsReq{Paths: []string{filepath.Join(c, "圖")}, To: filepath.Join(c, "圖")}, true); err == nil {
		t.Fatal("不能放進自己")
	}
	for _, p := range []string{"/", c, s.cfg.Root} {
		if _, err := s.trash(fsReq{Paths: []string{p}}); err == nil {
			t.Fatal("系統資料夾不能刪", p)
		}
	}

	r, err := s.zipFiles(fsReq{Paths: []string{filepath.Join(c, "圖"), filepath.Join(c, "out", "a.txt")}, To: c, Name: "包.zip"})
	if err != nil {
		t.Fatal(err)
	}
	r, err = s.unzip(fsReq{Path: r.Paths[0]})
	if err != nil || get(filepath.Join(c, "包", "圖", "b.txt")) != "B" || get(filepath.Join(c, "包", "a.txt")) != "A" {
		t.Fatal("壓縮再解開", err)
	}

	// Windows 檔案總管壓的 Big5 檔名，以及想跳出資料夾的路徑
	z, _ := os.Create(filepath.Join(c, "big5.zip"))
	zw := zip.NewWriter(z)
	b5, _ := traditionalchinese.Big5.NewEncoder().String("圖面/平面圖.txt")
	w, _ := zw.CreateHeader(&zip.FileHeader{Name: b5, NonUTF8: true})
	w.Write([]byte("X"))
	w, _ = zw.Create("../evil.txt")
	w.Write([]byte("E"))
	zw.Close()
	z.Close()
	r, err = s.unzip(fsReq{Path: filepath.Join(c, "big5.zip")})
	if err != nil || r.Skipped != 1 || get(filepath.Join(c, "big5", "圖面", "平面圖.txt")) != "X" || exists(filepath.Join(c, "evil.txt")) {
		t.Fatal("Big5 或路徑防護", r, err)
	}
	if l, _ := find(c, "平面"); len(l) != 1 {
		t.Fatal("搜尋", l)
	}
}
