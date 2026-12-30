package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func run() error {
	exe := os.Getenv("DUAL_CODEX")
	if exe == "" {
		return fmt.Errorf("use noodle-dual.cmd")
	}
	dir, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	if strings.EqualFold(filepath.Clean(os.Getenv("NOODLE_WORKTREE")), filepath.Clean(os.Getenv("DUAL_ROOT"))) {
		fmt.Fprintln(os.Stderr, "Noodle scheduler: A")
		return launch(exe, filepath.Join(dir, ".codex"), false)
	}
	for {
		for i, name := range []string{".codex", ".codex-noodle-b"} {
			home := filepath.Join(dir, name)
			path, err := syscall.UTF16PtrFromString(filepath.Join(home, "noodle-slot.lock"))
			if err != nil {
				return err
			}
			lock, err := syscall.CreateFile(path, syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
			if err == syscall.Errno(32) {
				continue
			}
			if err != nil {
				return err
			}
			defer syscall.CloseHandle(lock)
			fmt.Fprintf(os.Stderr, "Noodle Codex %c: %s\n", 'A'+i, filepath.Base(os.Getenv("NOODLE_WORKTREE")))
			return launch(exe, home, i == 1)
		}
		time.Sleep(250 * time.Millisecond)
	}
}

func launch(exe, home string, second bool) error {
	args := os.Args[1:]
	if second && len(args) > 0 && args[0] == "exec" {
		args = append(args, "--approvals-reviewer", "auto-review", "-c", "windows.sandbox=\"unelevated\"")
	}
	cmd := exec.Command(exe, args...)
	cmd.Env = append(os.Environ(), "CODEX_HOME="+home, "PATH="+os.Getenv("DUAL_PATH"))
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	return cmd.Run()
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
