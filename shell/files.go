package main

// 案件檔案清單用的檔案操作：改名、複製、搬移、刪除（進資源回收筒）、壓縮、解壓縮、搜尋。
// 原則：任何會蓋掉或移除檔案的動作，舊檔都先進資源回收筒，不直接刪除。

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"golang.org/x/text/encoding/traditionalchinese"
)

type fsReq struct {
	Op       string   `json:"op"`
	Path     string   `json:"path"`
	Paths    []string `json:"paths"`
	To       string   `json:"to"`
	Name     string   `json:"name"`
	Conflict string   `json:"conflict"` // 空白＝有同名就先回報；replace＝取代；keep＝兩個都留
}

type fsRes struct {
	OK        bool     `json:"ok"`
	Conflicts []string `json:"conflicts,omitempty"`
	Paths     []string `json:"paths,omitempty"`
	Skipped   int      `json:"skipped,omitempty"`
}

var badName = regexp.MustCompile(`[\\/:*?"<>|\x00-\x1f]`)
var devName = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$`)

func checkName(n string) error {
	if strings.TrimSpace(n) == "" || n == "." || n == ".." {
		return errors.New("請輸入名稱")
	}
	if badName.MatchString(n) {
		return errors.New(`名稱不能包含這些符號：\ / : * ? " < > |`)
	}
	if strings.HasSuffix(n, ".") || strings.HasSuffix(n, " ") || devName.MatchString(n) {
		return errors.New("不能使用這個名稱")
	}
	return nil
}

func absClean(p string) (string, error) {
	if p == "" || !filepath.IsAbs(p) {
		return "", errors.New("路徑不正確")
	}
	return filepath.Clean(p), nil
}

func exists(p string) bool { _, err := os.Lstat(p); return err == nil }

func samePath(a, b string) bool {
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}

// within 判斷 p 是不是 dir 本身或在 dir 裡面
func within(p, dir string) bool {
	p, dir = strings.ToLower(filepath.Clean(p)), strings.ToLower(filepath.Clean(dir))
	return p == dir || strings.HasPrefix(p, strings.TrimRight(dir, `\/`)+string(filepath.Separator))
}

// uniquePath：同名時改成「名稱 (2).pdf」
func uniquePath(dir, name string) string {
	p := filepath.Join(dir, name)
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	for i := 2; exists(p); i++ {
		p = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", base, i, ext))
	}
	return p
}

// guardRemove 不讓程式搬走或刪除磁碟根目錄、系統資料夾（或包住它的上層）
func (s *Server) guardRemove(p string) error {
	if filepath.Dir(p) == p {
		return errors.New("不能移動或刪除整個磁碟")
	}
	s.mu.Lock()
	root := s.cfg.Root
	s.mu.Unlock()
	if root != "" && within(root, p) {
		return errors.New("不能移動或刪除系統資料夾")
	}
	return nil
}

func busyErr(err error, p string) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("找不到「%s」，可能已被移動或刪除", filepath.Base(p))
	}
	var en syscall.Errno
	if errors.Is(err, os.ErrPermission) || (errors.As(err, &en) && (en == 32 || en == 33)) {
		return fmt.Errorf("「%s」無法處理，可能正被 Word 或其他程式開著", filepath.Base(p))
	}
	return err
}

// copyAny 複製檔案或整個資料夾；資料夾同名時合併，檔案同名時舊檔先進回收筒
func (s *Server) copyAny(src, dst string) error {
	fi, err := os.Stat(src)
	if err != nil {
		return busyErr(err, src)
	}
	if fi.IsDir() {
		if err := os.MkdirAll(dst, 0o755); err != nil {
			return busyErr(err, dst)
		}
		des, err := os.ReadDir(src)
		if err != nil {
			return busyErr(err, src)
		}
		for _, de := range des {
			if err := s.copyAny(filepath.Join(src, de.Name()), filepath.Join(dst, de.Name())); err != nil {
				return err
			}
		}
		return nil
	}
	f, err := os.Open(src)
	if err != nil {
		return busyErr(err, src)
	}
	defer f.Close()
	if exists(dst) {
		if err := s.ui.Trash([]string{dst}); err != nil {
			return busyErr(err, dst)
		}
	}
	if err := writeAtomic(dst, f); err != nil {
		return err
	}
	_ = os.Chtimes(dst, time.Now(), fi.ModTime())
	return nil
}

func (s *Server) moveAny(src, dst string) error {
	err := os.Rename(src, dst)
	if err == nil {
		return nil
	}
	// 不同磁碟不能直接搬：複製完成後，原檔進回收筒
	if filepath.VolumeName(src) == filepath.VolumeName(dst) && !errors.Is(err, syscall.EXDEV) {
		return busyErr(err, src)
	}
	if err := s.copyAny(src, dst); err != nil {
		return err
	}
	return busyErr(s.ui.Trash([]string{src}), src)
}

func (s *Server) transfer(in fsReq, move bool) (*fsRes, error) {
	to, err := absClean(in.To)
	if err != nil {
		return nil, err
	}
	if fi, err := os.Stat(to); err != nil || !fi.IsDir() {
		return nil, errors.New("找不到要放的資料夾")
	}
	var srcs []string
	var clash []string
	for _, p := range in.Paths {
		p, err := absClean(p)
		if err != nil {
			return nil, err
		}
		fi, err := os.Stat(p)
		if err != nil {
			return nil, busyErr(err, p)
		}
		if fi.IsDir() && within(to, p) {
			return nil, fmt.Errorf("不能把「%s」放進它自己裡面", filepath.Base(p))
		}
		same := samePath(filepath.Dir(p), to)
		if move {
			if err := s.guardRemove(p); err != nil {
				return nil, err
			}
			if same {
				continue
			}
		}
		srcs = append(srcs, p)
		if !same && exists(filepath.Join(to, filepath.Base(p))) {
			clash = append(clash, filepath.Base(p))
		}
	}
	if len(clash) > 0 && in.Conflict == "" {
		return &fsRes{Conflicts: clash}, nil
	}
	res := &fsRes{OK: true}
	for _, p := range srcs {
		dst := filepath.Join(to, filepath.Base(p))
		if exists(dst) {
			if in.Conflict == "keep" || samePath(p, dst) {
				dst = uniquePath(to, filepath.Base(p))
			} else {
				a, _ := os.Stat(p)
				b, _ := os.Stat(dst)
				if a != nil && b != nil && a.IsDir() != b.IsDir() {
					return nil, fmt.Errorf("「%s」一個是檔案、一個是資料夾，不能取代", filepath.Base(p))
				}
				if move { // 取代：複製合併過去，原檔再進回收筒
					if err := s.copyAny(p, dst); err != nil {
						return nil, err
					}
					if err := s.ui.Trash([]string{p}); err != nil {
						return nil, busyErr(err, p)
					}
					res.Paths = append(res.Paths, dst)
					continue
				}
			}
		}
		if move {
			err = s.moveAny(p, dst)
		} else {
			err = s.copyAny(p, dst)
		}
		if err != nil {
			return nil, err
		}
		res.Paths = append(res.Paths, dst)
	}
	return res, nil
}

func (s *Server) rename(in fsReq) (*fsRes, error) {
	p, err := absClean(in.Path)
	if err != nil {
		return nil, err
	}
	if err := checkName(in.Name); err != nil {
		return nil, err
	}
	if err := s.guardRemove(p); err != nil {
		return nil, err
	}
	dst := filepath.Join(filepath.Dir(p), in.Name)
	if dst == p {
		return &fsRes{OK: true, Paths: []string{p}}, nil
	}
	if exists(dst) {
		a, e1 := os.Stat(p)
		b, e2 := os.Stat(dst)
		if e1 != nil || e2 != nil || !os.SameFile(a, b) { // 只改大小寫時是同一個檔
			return nil, fmt.Errorf("已經有「%s」", in.Name)
		}
	}
	if err := os.Rename(p, dst); err != nil {
		return nil, busyErr(err, p)
	}
	return &fsRes{OK: true, Paths: []string{dst}}, nil
}

func (s *Server) trash(in fsReq) (*fsRes, error) {
	var ps []string
	for _, p := range in.Paths {
		p, err := absClean(p)
		if err != nil {
			return nil, err
		}
		if err := s.guardRemove(p); err != nil {
			return nil, err
		}
		if !exists(p) {
			return nil, busyErr(os.ErrNotExist, p)
		}
		ps = append(ps, p)
	}
	if len(ps) == 0 {
		return &fsRes{OK: true}, nil
	}
	if err := s.ui.Trash(ps); err != nil {
		return nil, busyErr(err, ps[0])
	}
	return &fsRes{OK: true}, nil
}

func (s *Server) zipFiles(in fsReq) (*fsRes, error) {
	to, err := absClean(in.To)
	if err != nil {
		return nil, err
	}
	if err := checkName(in.Name); err != nil {
		return nil, err
	}
	dst := uniquePath(to, in.Name)
	pr, pw := io.Pipe()
	go func() {
		zw := zip.NewWriter(pw)
		used := map[string]bool{}
		var werr error
		for _, p := range in.Paths {
			if werr = addZip(zw, filepath.Clean(p), used); werr != nil {
				break
			}
		}
		if werr == nil {
			werr = zw.Close()
		}
		_ = pw.CloseWithError(werr)
	}()
	err = writeAtomic(dst, pr)
	_ = pr.CloseWithError(errors.New("closed"))
	if err != nil {
		return nil, err
	}
	return &fsRes{OK: true, Paths: []string{dst}}, nil
}

func addZip(zw *zip.Writer, root string, used map[string]bool) error {
	if !filepath.IsAbs(root) {
		return errors.New("路徑不正確")
	}
	top := filepath.Base(root)
	ext := filepath.Ext(top)
	for i := 2; used[strings.ToLower(top)]; i++ {
		top = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(filepath.Base(root), ext), i, ext)
	}
	used[strings.ToLower(top)] = true
	return filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return busyErr(err, p)
		}
		// 程式寫檔中的暫存檔（包含正在產生的這個 zip）與 Word 鎖定檔不放進去
		if strings.HasPrefix(d.Name(), "~$") || strings.EqualFold(d.Name(), "desktop.ini") {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return err
		}
		name := path.Join(top, filepath.ToSlash(rel))
		fi, err := os.Stat(p)
		if err != nil {
			return busyErr(err, p)
		}
		hd, err := zip.FileInfoHeader(fi)
		if err != nil {
			return err
		}
		hd.Name = name
		if fi.IsDir() {
			hd.Name += "/"
			_, err = zw.CreateHeader(hd)
			return err
		}
		hd.Method = zip.Deflate
		w, err := zw.CreateHeader(hd)
		if err != nil {
			return err
		}
		f, err := os.Open(p)
		if err != nil {
			return busyErr(err, p)
		}
		defer f.Close()
		_, err = io.Copy(w, f)
		return busyErr(err, p)
	})
}

// zipName 還原檔名：Windows 檔案總管壓的 zip 中文檔名是 Big5
func zipName(f *zip.File) string {
	n := f.Name
	if f.NonUTF8 {
		if b, err := traditionalchinese.Big5.NewDecoder().String(n); err == nil {
			n = b
		}
	}
	return strings.ReplaceAll(n, `\`, "/")
}

func (s *Server) unzip(in fsReq) (*fsRes, error) {
	p, err := absClean(in.Path)
	if err != nil {
		return nil, err
	}
	zr, err := zip.OpenReader(p)
	if err != nil {
		if errors.Is(err, zip.ErrFormat) {
			return nil, errors.New("不是有效的 zip 檔，或檔案已損壞")
		}
		return nil, busyErr(err, p)
	}
	defer zr.Close()
	for _, f := range zr.File {
		if f.Flags&1 != 0 {
			return nil, errors.New("這個 zip 有設定密碼，請用檔案總管開啟")
		}
	}
	dst := uniquePath(filepath.Dir(p), strings.TrimSuffix(filepath.Base(p), filepath.Ext(p)))
	if err := os.MkdirAll(dst, 0o755); err != nil {
		return nil, busyErr(err, dst)
	}
	res := &fsRes{OK: true, Paths: []string{dst}}
	for _, f := range zr.File {
		n := zipName(f)
		isDir := strings.HasSuffix(n, "/")
		var parts []string
		bad := strings.HasPrefix(n, "/") || (!isDir && !f.Mode().IsRegular())
		for _, x := range strings.Split(strings.Trim(n, "/"), "/") {
			if x == ".." || strings.Contains(x, ":") {
				bad = true
			}
			if x == "" || x == "." {
				continue
			}
			x = strings.TrimRight(badName.ReplaceAllString(x, "_"), ". ")
			if x == "" || devName.MatchString(x) {
				x = "_" + x
			}
			parts = append(parts, x)
		}
		if bad || len(parts) == 0 {
			res.Skipped++
			continue
		}
		out := filepath.Join(append([]string{dst}, parts...)...)
		if !within(out, dst) {
			res.Skipped++
			continue
		}
		if isDir {
			if err := os.MkdirAll(out, 0o755); err != nil {
				return nil, busyErr(err, out)
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
			return nil, busyErr(err, out)
		}
		r, err := f.Open()
		if err != nil {
			return nil, err
		}
		err = writeAtomic(out, r)
		r.Close()
		if err != nil {
			return nil, err
		}
		_ = os.Chtimes(out, time.Now(), f.Modified)
	}
	return res, nil
}

type found struct {
	entry
	Path string `json:"path"`
}

// find 在資料夾和子資料夾裡找檔名；最多 300 筆、8 秒，避免雲端資料夾太大卡住
func find(dir, q string) ([]found, bool) {
	out, q, end := []found{}, strings.ToLower(q), time.Now().Add(8*time.Second)
	more := false
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if len(out) >= 300 || time.Now().After(end) {
			more = true
			return filepath.SkipAll
		}
		if err != nil || p == dir {
			return nil
		}
		n := d.Name()
		if strings.HasPrefix(n, "~$") || strings.HasPrefix(n, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.Contains(strings.ToLower(n), q) {
			if fi, err := d.Info(); err == nil {
				out = append(out, found{entry{n, d.IsDir(), fi.Size(), fi.ModTime().UnixMilli()}, p})
			}
		}
		return nil
	})
	return out, more
}

func (s *Server) fileRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/find", func(w http.ResponseWriter, r *http.Request) {
		p, err := qpath(r)
		if err != nil {
			errOut(w, 400, err)
			return
		}
		list, more := find(p, r.URL.Query().Get("q"))
		jsonOut(w, map[string]any{"list": list, "more": more})
	})
	mux.HandleFunc("POST /api/fs", func(w http.ResponseWriter, r *http.Request) {
		var in fsReq
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			errOut(w, 400, err)
			return
		}
		var res *fsRes
		var err error
		switch in.Op {
		case "rename":
			res, err = s.rename(in)
		case "copy":
			res, err = s.transfer(in, false)
		case "move":
			res, err = s.transfer(in, true)
		case "trash":
			res, err = s.trash(in)
		case "zip":
			res, err = s.zipFiles(in)
		case "unzip":
			res, err = s.unzip(in)
		default:
			err = errors.New("不支援的動作")
		}
		if err != nil {
			errOut(w, 422, err)
			return
		}
		jsonOut(w, res)
	})
}
