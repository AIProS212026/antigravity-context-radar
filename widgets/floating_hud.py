#!/usr/bin/env python3
"""Lightweight cross-platform Floating HUD for Antigravity Context Radar (macOS & Linux)."""

import argparse
import json
import os
import signal
import sys
import tkinter as tk
import urllib.request
from datetime import datetime, timezone


def fmt_tok(val: float) -> str:
    n = float(val or 0)
    if n >= 1_000_000:
        return f"{n / 1_000_000:.2f}M"
    if n >= 1_000:
        return f"{n / 1_000:.1f}k"
    return str(int(round(n)))


def fmt_rel_time(iso_str: str) -> str:
    if not iso_str:
        return ""
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        secs = max(0, int((datetime.now(timezone.utc) - dt.astimezone(timezone.utc)).total_seconds()))
        if secs < 60:
            return "just now"
        mins = secs // 60
        if mins < 60:
            return f"{mins}m ago"
        hrs = mins // 60
        if hrs < 24:
            return f"{hrs}h ago"
        return f"{hrs // 24}d ago"
    except Exception:
        return ""


def fmt_reset_reason(reason: str) -> str:
    return {
        "compaction": "compact",
        "model_switch": "model",
        "idle_ttl_15m": "idle 15m+",
        "idle_ttl_5m": "idle 5m+",
        "prefix_change": "prefix",
        "ttl_or_prefix_change": "TTL",
    }.get(reason or "", reason or "")


class FloatingHudApp:
    def __init__(self, api_base: str, token: str, data_dir: str) -> None:
        self.api_base = api_base.rstrip("/")
        self.token = token
        self.data_dir = data_dir
        os.makedirs(self.data_dir, exist_ok=True)
        self.pid_file = os.path.join(self.data_dir, "floating_widget.pid")
        self.pos_file = os.path.join(self.data_dir, "widget_pos.json")

        self._enforce_single_instance()

        self.root = tk.Tk()
        self.root.title("Context Radar HUD")
        self.root.overrideredirect(True)
        self.root.resizable(False, False)

        self.mode = "pill"
        self.last_server_mode = ""
        self.fail_count = 0
        self.drag_x = 0
        self.drag_y = 0

        self.outer = tk.Frame(self.root, bg="#0F172A", highlightbackground="#38BDF8", highlightthickness=1)
        self.outer.pack(fill="both", expand=True)

        self._build_pill()
        self._build_card()
        self._bind_drag(self.outer)
        self._restore_position()
        self.set_mode("pill")

        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.root.after(100, self.refresh)

    def _enforce_single_instance(self) -> None:
        if os.path.exists(self.pid_file):
            try:
                old_pid = int(open(self.pid_file, "r", encoding="utf-8").read().strip())
                if old_pid > 0 and old_pid != os.getpid():
                    os.kill(old_pid, signal.SIGTERM)
            except Exception:
                pass
        with open(self.pid_file, "w", encoding="utf-8") as f:
            f.write(str(os.getpid()))

    def _cleanup_pid(self) -> None:
        try:
            if os.path.exists(self.pid_file):
                stored = open(self.pid_file, "r", encoding="utf-8").read().strip()
                if stored == str(os.getpid()):
                    os.remove(self.pid_file)
        except Exception:
            pass

    def _restore_position(self) -> None:
        restored = False
        if os.path.exists(self.pos_file):
            try:
                pos = json.load(open(self.pos_file, "r", encoding="utf-8"))
                left = int(pos.get("left", 0))
                top = int(pos.get("top", 0))
                sw = self.root.winfo_screenwidth()
                sh = self.root.winfo_screenheight()
                if 0 <= left <= max(0, sw - 80) and 0 <= top <= max(0, sh - 40):
                    self.root.geometry(f"+{left}+{top}")
                    restored = True
            except Exception:
                pass
        if not restored:
            sw = self.root.winfo_screenwidth()
            self.root.geometry(f"+{max(20, sw - 460)}+28")

    def _save_position(self) -> None:
        try:
            with open(self.pos_file, "w", encoding="utf-8") as f:
                json.dump({"left": self.root.winfo_x(), "top": self.root.winfo_y()}, f)
        except Exception:
            pass

    def _bind_drag(self, widget: tk.Widget) -> None:
        widget.bind("<ButtonPress-1>", self._start_drag)
        widget.bind("<B1-Motion>", self._on_drag)
        widget.bind("<ButtonRelease-1>", lambda _e: self._save_position())

    def _start_drag(self, event: tk.Event) -> None:
        self.drag_x = event.x_root - self.root.winfo_x()
        self.drag_y = event.y_root - self.root.winfo_y()

    def _on_drag(self, event: tk.Event) -> None:
        x = event.x_root - self.drag_x
        y = event.y_root - self.drag_y
        self.root.geometry(f"+{x}+{y}")

    def _build_pill(self) -> None:
        self.pill_frame = tk.Frame(self.outer, bg="#0F172A", padx=10, pady=6)
        self._bind_drag(self.pill_frame)

        self.pill_dot = tk.Label(self.pill_frame, text="●", fg="#10B981", bg="#0F172A", font=("TkDefaultFont", 10))
        self.pill_state = tk.Label(self.pill_frame, text="", fg="#10B981", bg="#0F172A", font=("TkDefaultFont", 9, "bold"))
        self.pill_guard = tk.Label(self.pill_frame, text="", fg="#F59E0B", bg="#0F172A", font=("TkDefaultFont", 9, "bold"))
        self.pill_proj = tk.Label(self.pill_frame, text="", fg="#94A3B8", bg="#0F172A", font=("TkDefaultFont", 10, "bold"))
        self.pill_speed = tk.Label(self.pill_frame, text="-- tok/s", fg="#F8FAFC", bg="#0F172A", font=("TkDefaultFont", 10, "bold"))
        self.pill_ctx = tk.Label(self.pill_frame, text="Ctx --%", fg="#38BDF8", bg="#0F172A", font=("TkDefaultFont", 10, "bold"))
        self.pill_cache = tk.Label(self.pill_frame, text="Cache --%", fg="#10B981", bg="#0F172A", font=("TkDefaultFont", 10))
        self.pill_req = tk.Label(self.pill_frame, text="Req --", fg="#94A3B8", bg="#0F172A", font=("TkDefaultFont", 10))
        self.btn_expand = tk.Button(
            self.pill_frame, text="+", command=lambda: self.set_mode("card"),
            bg="#273449", fg="#F8FAFC", bd=0, padx=6, pady=1, cursor="hand2"
        )
        self.btn_close_pill = tk.Button(
            self.pill_frame, text="x", command=self.close,
            bg="#273449", fg="#94A3B8", bd=0, padx=6, pady=1, cursor="hand2"
        )

        for w in (self.pill_dot, self.pill_speed, self.pill_ctx, self.pill_cache, self.pill_req, self.btn_expand, self.btn_close_pill):
            if not isinstance(w, tk.Button):
                self._bind_drag(w)

        self.pill_dot.pack(side="left", padx=(0, 5))
        self.pill_speed.pack(side="left", padx=(0, 8))
        self.pill_ctx.pack(side="left", padx=(0, 8))
        self.pill_cache.pack(side="left", padx=(0, 8))
        self.pill_req.pack(side="left", padx=(0, 8))
        self.btn_expand.pack(side="left", padx=(2, 3))
        self.btn_close_pill.pack(side="left")

    def _build_card(self) -> None:
        self.card_frame = tk.Frame(self.outer, bg="#0F172A", padx=12, pady=10, width=300)
        self._bind_drag(self.card_frame)

        top = tk.Frame(self.card_frame, bg="#0F172A")
        top.pack(fill="x", pady=(0, 4))
        self._bind_drag(top)

        self.card_dot = tk.Label(top, text="●", fg="#10B981", bg="#0F172A", font=("TkDefaultFont", 10))
        self.card_title = tk.Label(top, text="Context Radar", fg="#F8FAFC", bg="#0F172A", font=("TkDefaultFont", 11, "bold"))
        self.card_guard = tk.Label(top, text="", fg="#F59E0B", bg="#3B250B", padx=5, pady=1, font=("TkDefaultFont", 8, "bold"))
        self.card_state = tk.Label(top, text="IDLE", fg="#94A3B8", bg="#273449", padx=5, pady=1, font=("TkDefaultFont", 8, "bold"))
        self.card_scope = tk.Label(top, text="Conv", fg="#94A3B8", bg="#273449", padx=5, pady=1, font=("TkDefaultFont", 8, "bold"))
        self.btn_collapse = tk.Button(
            top, text="-", command=lambda: self.set_mode("pill"),
            bg="#273449", fg="#F8FAFC", bd=0, padx=6, pady=0, cursor="hand2"
        )
        self.btn_close_card = tk.Button(
            top, text="x", command=self.close,
            bg="#273449", fg="#94A3B8", bd=0, padx=6, pady=0, cursor="hand2"
        )
        self.card_dot.pack(side="left", padx=(0, 5))
        self.card_title.pack(side="left")
        self.btn_close_card.pack(side="right")
        self.btn_collapse.pack(side="right", padx=(0, 3))
        self.card_scope.pack(side="right", padx=(0, 5))
        self.card_state.pack(side="right", padx=(0, 4))

        self.card_conv = tk.Label(self.card_frame, text="Loading...", fg="#94A3B8", bg="#0F172A", anchor="w", font=("TkDefaultFont", 9))
        self.card_conv.pack(fill="x")
        self.card_model = tk.Label(self.card_frame, text="", fg="#64748B", bg="#0F172A", anchor="w", font=("TkDefaultFont", 8))
        self.card_model.pack(fill="x", pady=(0, 6))

        grid = tk.Frame(self.card_frame, bg="#0F172A")
        grid.pack(fill="x")
        grid.columnconfigure(0, weight=1, uniform="t")
        grid.columnconfigure(1, weight=1, uniform="t")

        self.tile1 = tk.Frame(grid, bg="#1E293B", padx=8, pady=6)
        self.tile1.grid(row=0, column=0, sticky="nsew", padx=(0, 4), pady=(0, 4))
        self.lbl1 = tk.Label(self.tile1, text="SPEED", fg="#94A3B8", bg="#1E293B", anchor="w", font=("TkDefaultFont", 8, "bold"))
        self.lbl1.pack(fill="x")
        self.card_speed = tk.Label(self.tile1, text="-- tok/s", fg="#F8FAFC", bg="#1E293B", anchor="w", font=("TkDefaultFont", 12, "bold"))
        self.card_speed.pack(fill="x")

        self.tile2 = tk.Frame(grid, bg="#1E293B", padx=8, pady=6)
        self.tile2.grid(row=0, column=1, sticky="nsew", padx=(4, 0), pady=(0, 4))
        self.lbl2 = tk.Label(self.tile2, text="CONTEXT", fg="#94A3B8", bg="#1E293B", anchor="w", font=("TkDefaultFont", 8, "bold"))
        self.lbl2.pack(fill="x")
        self.card_ctx = tk.Label(self.tile2, text="--%", fg="#38BDF8", bg="#1E293B", anchor="w", font=("TkDefaultFont", 12, "bold"))
        self.card_ctx.pack(fill="x")
        self.card_ctx_sub = tk.Label(self.tile2, text="", fg="#94A3B8", bg="#1E293B", anchor="w", font=("TkDefaultFont", 8))
        self.card_ctx_sub.pack(fill="x")

        self.tile3 = tk.Frame(grid, bg="#1E293B", padx=8, pady=6)
        self.tile3.grid(row=1, column=0, sticky="nsew", padx=(0, 4), pady=(4, 0))
        self.lbl3 = tk.Label(self.tile3, text="WARM CACHE", fg="#94A3B8", bg="#1E293B", anchor="w", font=("TkDefaultFont", 8, "bold"))
        self.lbl3.pack(fill="x")
        self.card_cache = tk.Label(self.tile3, text="--%", fg="#10B981", bg="#1E293B", anchor="w", font=("TkDefaultFont", 12, "bold"))
        self.card_cache.pack(fill="x")
        self.card_cache_sub = tk.Label(self.tile3, text="No resets", fg="#94A3B8", bg="#1E293B", anchor="w", font=("TkDefaultFont", 8))
        self.card_cache_sub.pack(fill="x")

        self.tile4 = tk.Frame(grid, bg="#1E293B", padx=8, pady=6)
        self.tile4.grid(row=1, column=1, sticky="nsew", padx=(4, 0), pady=(4, 0))
        self.lbl4 = tk.Label(self.tile4, text="REQUESTS", fg="#94A3B8", bg="#1E293B", anchor="w", font=("TkDefaultFont", 8, "bold"))
        self.lbl4.pack(fill="x")
        self.card_req = tk.Label(self.tile4, text="--", fg="#F8FAFC", bg="#1E293B", anchor="w", font=("TkDefaultFont", 12, "bold"))
        self.card_req.pack(fill="x")

        for w in (self.card_dot, self.card_title, self.card_conv, self.card_model, self.tile1, self.tile2, self.tile3, self.tile4):
            self._bind_drag(w)

    def set_mode(self, mode: str) -> None:
        self.mode = mode if mode in ("pill", "card") else "pill"
        if self.mode == "card":
            self.pill_frame.pack_forget()
            self.card_frame.pack(fill="both", expand=True)
        else:
            self.card_frame.pack_forget()
            self.pill_frame.pack(fill="both", expand=True)

    def apply_theme(self, theme_name: str, ctx_pct: float, warn_pct: float, danger_pct: float) -> None:
        is_light = theme_name == "light"
        bg = "#FFFFFF" if is_light else "#0F172A"
        fg_main = "#0F172A" if is_light else "#F8FAFC"
        fg_sub = "#475569" if is_light else "#94A3B8"
        tile_bg = "#F1F5F9" if is_light else "#1E293B"
        btn_bg = "#E2E8F0" if is_light else "#273449"
        accent = "#0284C7" if is_light else "#38BDF8"
        ctx_fg = "#EF4444" if ctx_pct >= danger_pct else ("#F59E0B" if ctx_pct >= warn_pct else accent)

        self.outer.configure(bg=bg, highlightbackground=accent)
        self.pill_frame.configure(bg=bg)
        self.card_frame.configure(bg=bg)
        for lbl, fg in (
            (self.pill_dot, None), (self.pill_state, None), (self.pill_guard, None),
            (self.pill_proj, fg_sub), (self.pill_speed, fg_main),
            (self.pill_ctx, ctx_fg), (self.pill_req, fg_sub), (self.pill_cache, None),
        ):
            lbl.configure(bg=bg)
            if fg:
                lbl.configure(fg=fg)

        for btn, fg in (
            (self.btn_expand, fg_main), (self.btn_close_pill, fg_sub),
            (self.btn_collapse, fg_main), (self.btn_close_card, fg_sub),
        ):
            btn.configure(bg=btn_bg, fg=fg)

        self.card_dot.configure(bg=bg)
        self.card_title.configure(bg=bg, fg=fg_main)
        self.card_conv.configure(bg=bg, fg=fg_sub)
        self.card_model.configure(bg=bg, fg=fg_sub)
        self.card_scope.configure(bg=btn_bg, fg=fg_sub)

        for t, lbl, val in (
            (self.tile1, self.lbl1, self.card_speed),
            (self.tile2, self.lbl2, self.card_ctx),
            (self.tile3, self.lbl3, self.card_cache),
            (self.tile4, self.lbl4, self.card_req),
        ):
            t.configure(bg=tile_bg)
            lbl.configure(bg=tile_bg, fg=fg_sub)
            val.configure(bg=tile_bg)

        self.card_speed.configure(fg=fg_main)
        self.card_req.configure(fg=fg_main)
        self.card_ctx.configure(fg=ctx_fg)
        self.card_ctx_sub.configure(bg=tile_bg, fg=fg_sub)
        self.card_cache_sub.configure(bg=tile_bg, fg=fg_sub)

    def refresh(self) -> None:
        try:
            req = urllib.request.Request(
                f"{self.api_base}/api/hud",
                headers={"x-cr-token": self.token},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=2) as resp:
                hud = json.loads(resp.read().decode("utf-8"))
            self.fail_count = 0

            s = hud.get("settings") or {}
            if "floatingAlwaysOnTop" in s:
                try:
                    self.root.attributes("-topmost", bool(s["floatingAlwaysOnTop"]))
                except Exception:
                    pass
            if "floatingOpacity" in s:
                op = max(0.35, min(1.0, float(s["floatingOpacity"])))
                try:
                    self.root.attributes("-alpha", op)
                except Exception:
                    pass
            if s.get("floatingMode") and s["floatingMode"] != self.last_server_mode:
                self.last_server_mode = str(s["floatingMode"])
                self.set_mode(self.last_server_mode)

            spd = hud.get("avgTokensPerSec")
            spd_txt = f"{spd} tok/s" if spd is not None else "-- tok/s"
            ctx_pct = float(hud.get("contextPct") or 0.0)
            ctx_tok = fmt_tok(float(hud.get("contextTokens") or 0))
            cache_pct = round(float(hud.get("warmCacheHitRate") or 0.0) * 100, 1)
            sub_req = int(hud.get("subagentRequests") or 0)
            req_txt = f"{hud.get('mainRequests')} (+{sub_req}s)" if sub_req > 0 else str(hud.get("requests", "--"))

            is_run = hud.get("runState") == "running"
            elapsed = hud.get("turnElapsedSec")
            run_lbl = f"RUN {int(elapsed)}s" if is_run and elapsed is not None else ("RUN" if is_run else "IDLE")

            self.pill_state.pack_forget()
            self.pill_guard.pack_forget()
            self.pill_proj.pack_forget()

            anchor = self.pill_speed
            if is_run:
                self.pill_state.configure(text=run_lbl)
                self.pill_state.pack(side="left", before=anchor, padx=(0, 6))
                self.card_state.configure(text=run_lbl, fg="#10B981", bg="#132E28")
            else:
                self.card_state.configure(text="IDLE", fg="#94A3B8", bg="#273449")

            g_count = int(hud.get("guardrailCount") or 0)
            self.card_guard.pack_forget()
            if g_count > 0:
                self.pill_guard.configure(text=f"!{g_count}")
                self.pill_guard.pack(side="left", before=anchor, padx=(0, 6))
                self.card_guard.configure(text=f"! {g_count}")
                self.card_guard.pack(side="right", padx=(0, 4))

            proj_name = str(hud.get("projectName") or "")
            if proj_name:
                self.pill_proj.configure(text=proj_name[:18])
                self.pill_proj.pack(side="left", before=anchor, padx=(0, 6))

            self.pill_speed.configure(text=spd_txt)
            self.pill_ctx.configure(text=f"Ctx {ctx_pct:g}% ({ctx_tok})")
            self.pill_cache.configure(
                text=f"Cache {cache_pct:g}%",
                fg="#F59E0B" if hud.get("requestsSinceLastCacheReset") == 0 else "#10B981",
            )
            self.pill_req.configure(text=f"Req {hud.get('requests', '--')}")

            hud_scope = str(hud.get("scope") or "conversation")
            title = str(hud.get("activeTitle") or "")
            if hud_scope == "global":
                self.card_scope.configure(text="All")
                self.card_conv.configure(text=title[:38])
            elif hud_scope == "project":
                self.card_scope.configure(text="Proj")
                self.card_conv.configure(text=title[:38])
            else:
                self.card_scope.configure(text="Conv")
                full = f"{proj_name} · {title}" if proj_name else title
                self.card_conv.configure(text=full[:38])

            active_model = str(hud.get("activeModel") or "")
            active_tier = str(hud.get("activeTier") or "")
            tier_prefix = "[PLAN] " if active_tier == "plan" else ("[EXEC] " if active_tier == "execution" else "")
            self.card_model.configure(text=f"{tier_prefix}{active_model}" if active_model else "")

            self.card_speed.configure(text=spd_txt)
            self.card_ctx.configure(text=f"{ctx_pct:g}% ({ctx_tok})")
            self.card_cache.configure(text=f"{cache_pct:g}%")
            self.card_req.configure(text=req_txt)

            warn_pct = float(s.get("contextWarningPct") or 70.0)
            danger_pct = float(s.get("contextDangerPct") or 85.0)
            burn = hud.get("contextBurn") or {}
            if ctx_pct >= danger_pct:
                self.card_ctx_sub.configure(text=f"Above {int(danger_pct)}% danger")
            elif burn.get("turnsToDanger") is not None:
                self.card_ctx_sub.configure(text=f"~{int(burn['turnsToDanger'])} turns to {int(burn.get('dangerPct', danger_pct))}%")
            elif burn.get("avgTokensPerTurn") and float(burn["avgTokensPerTurn"]) > 0:
                self.card_ctx_sub.configure(text=f"+{fmt_tok(float(burn['avgTokensPerTurn']))}/turn")
            else:
                self.card_ctx_sub.configure(text="")

            saved_tok = float((hud.get("cacheSavings") or {}).get("tokensSaved") or hud.get("cacheReadTokens") or 0)
            last_reset = str(hud.get("lastCacheResetAt") or "")
            if last_reset:
                rel = fmt_rel_time(last_reset)
                rsn = fmt_reset_reason(str(hud.get("lastCacheResetReason") or ""))
                txt = f"Reset {rel} · {rsn}" if rel and rsn else (f"Reset {rel}" if rel else "Reset recorded")
                self.card_cache_sub.configure(text=txt)
            elif saved_tok > 0:
                self.card_cache_sub.configure(text=f"Saved {fmt_tok(saved_tok)} tok")
            else:
                self.card_cache_sub.configure(text="No resets")

            dot_fg = "#10B981" if is_run else ("#38BDF8" if hud.get("timingHookActive") else "#64748B")
            self.pill_dot.configure(fg=dot_fg)
            self.card_dot.configure(fg=dot_fg)

            self.apply_theme(str(s.get("theme") or "dark"), ctx_pct, warn_pct, danger_pct)
        except Exception:
            self.fail_count += 1
            if self.fail_count >= 5:
                self.close()
                return
        self.root.after(2000, self.refresh)

    def close(self) -> None:
        self._cleanup_pid()
        try:
            self.root.destroy()
        except Exception:
            pass

    def run(self) -> None:
        try:
            self.root.mainloop()
        finally:
            self._cleanup_pid()


def main() -> int:
    parser = argparse.ArgumentParser(description="Antigravity Context Radar Floating HUD")
    parser.add_argument("--api-base", required=True)
    parser.add_argument("--token", required=True)
    parser.add_argument("--data-dir", required=True)
    args = parser.parse_args()
    app = FloatingHudApp(args.api_base, args.token, args.data_dir)
    app.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
