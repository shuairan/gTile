// Where windows go and how they get there. Knows nothing about the menu.
// A zone is a part of the screen in fractions: {x, y, w, h}, each 0..1. Layouts are written for a wide screen and
// turned for a tall one. The idea of the grid and the automatic tiling come from gTile (vibou, shuairan and others).
const Clutter = imports.gi.Clutter;
const Cinnamon = imports.gi.Cinnamon;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const Main = imports.ui.main;

const z = (x, y, w, h) => ({x, y, w, h});
const T = 1 / 3;
const LAYOUTS = [
    {id: 'halves', zones: [z(0, 0, .5, 1), z(.5, 0, .5, 1)]},
    {id: 'wide', zones: [z(0, 0, 2 * T, 1), z(2 * T, 0, T, 1)]},
    {id: 'thirds', zones: [z(0, 0, T, 1), z(T, 0, T, 1), z(2 * T, 0, T, 1)]},
    {id: 'quarters', zones: [z(0, 0, .5, .5), z(.5, 0, .5, .5), z(0, .5, .5, .5), z(.5, .5, .5, .5)]},
    {id: 'big', zones: [z(0, 0, .5, 1), z(.5, 0, .5, .5), z(.5, .5, .5, .5)]},
    {id: 'middle', zones: [z(0, 0, .25, 1), z(.25, 0, .5, 1), z(.75, 0, .25, 1)]},
];
const turn = o => z(o.y, o.x, o.h, o.w);

// n windows on a wide screen
const ARRANGE = {
    grid(n) {
        const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), out = [];
        for (let i = 0; i < n; i++) {
            const r = Math.floor(i / cols), inRow = r === rows - 1 ? n - cols * (rows - 1) : cols;   // the last row is filled
            out.push(z((i % cols) / inRow, r / rows, 1 / inRow, 1 / rows));
        }
        return out;
    },
    main(n) {
        if (n === 1) return [z(0, 0, 1, 1)];
        const out = [z(0, 0, .5, 1)];
        for (let i = 0; i < n - 1; i++) out.push(z(.5, i / (n - 1), .5, 1 / (n - 1)));
        return out;
    },
    columns(n) { return Array.from({length: n}, (_, i) => z(i / n, 0, 1 / n, 1)); },
    rows(n) { return Array.from({length: n}, (_, i) => z(0, i / n, 1, 1 / n)); },
};

function cubic(x1, y1, x2, y2) {                 // CSS cubic-bezier
    const f = (a, b, t) => 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
    return p => {
        let lo = 0, hi = 1;
        for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (f(x1, x2, m) < p) lo = m; else hi = m; }
        return f(y1, y2, (lo + hi) / 2);
    };
}
const EASE = cubic(.2, 0, 0, 1), MOVE_MS = 260;

const close = (a, b) => Math.abs(a - b) < .02;

class Arranger {
    constructor() {
        this.gap = 8;
        this.animate = true;
        this._moving = new Map();                // window actor -> its running movement
        this._timers = new Set();
    }
    destroy() {
        for (const stop of [...this._moving.values()]) stop();
        for (const t of this._timers) GLib.source_remove(t);
        this._timers.clear();
    }

    // --- screens
    screens() { return Main.layoutManager.monitors.map((m, i) => i); }
    area(screen) { return global.workspace_manager.get_active_workspace().get_work_area_for_monitor(screen); }
    isTall(screen) { const a = this.area(screen); return a.height > a.width; }
    layouts(screen) {
        return this.isTall(screen) ? LAYOUTS.map(l => ({id: l.id, zones: l.zones.map(turn)})) : LAYOUTS;
    }
    arrangement(kind, n, screen) {
        const zones = ARRANGE[kind](n);
        // rows and columns are what they say on any screen; the others follow its shape
        return this.isTall(screen) && (kind === 'grid' || kind === 'main') ? zones.map(turn) : zones;
    }
    rect(zone, screen) {                         // the same gap everywhere, at the edges too
        const a = this.area(screen), g = this.gap, w = a.width - g, h = a.height - g;
        const x1 = Math.round(a.x + g + zone.x * w), y1 = Math.round(a.y + g + zone.y * h);
        const x2 = Math.round(a.x + (zone.x + zone.w) * w), y2 = Math.round(a.y + (zone.y + zone.h) * h);
        return {x: x1, y: y1, width: x2 - x1, height: y2 - y1};
    }
    zoneOf(win) {                                // where a window is now, as fractions of its screen
        const f = win.get_frame_rect(), a = this.area(win.get_monitor());
        return z((f.x - a.x) / a.width, (f.y - a.y) / a.height, f.width / a.width, f.height / a.height);
    }

    // --- windows: the one used last comes first
    windows() {
        const ws = global.workspace_manager.get_active_workspace();
        const seen = new Set();
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, ws).filter(w => {
            if (seen.has(w) || !Main.isInteresting(w) || w.is_fullscreen() || !w.allows_move()) return false;
            if (w.get_window_type() !== Meta.WindowType.NORMAL) return false;
            seen.add(w);
            return true;
        });
    }
    shown(screen) { return this.windows().filter(w => !w.minimized && w.get_monitor() === screen); }
    app(win) { return Cinnamon.WindowTracker.get_default().get_window_app(win); }
    name(win) {
        const app = this.app(win);
        return ((app && app.get_name()) || win.get_wm_class() || win.get_title() || '').replace(/(.) \(.*\)$/, '$1');   // "Terminal (Gnome-terminal)"
    }

    // --- moving. moves: [{win, zone, screen}] or [{win, rect}]. Returns a function that puts everything back.
    move(moves, whenSettled) {
        moves = moves.filter(m => this._alive(m.win));
        const before = moves.map(m => this._remember(m.win));
        for (const m of moves) {
            m.at = this._put(m.win, m.rect || this.rect(m.zone, m.screen));
            if (m.max) m.win.maximize(m.max);
        }
        // a window that was maximized gets its border back a moment later, which shifts it
        this._later(140, () => {
            for (const m of moves) {
                if (!m.max && this._alive(m.win) && !m.win.get_maximized() && m.at) this._settle(m.win, m.at);
            }
        });
        if (whenSettled) this._later(450, () => whenSettled(moves.filter(m => !m.max && this._tooBig(m)).map(m => m.win)));
        return () => {
            for (const b of before) {
                if (!this._alive(b.win)) continue;
                this._put(b.win, b.rect);
                if (b.max) b.win.maximize(b.max);
                if (b.minimized) b.win.minimize();
            }
        };
    }
    _alive(win) { return !!win.get_compositor_private(); }
    _remember(win) {
        const f = win.get_frame_rect();
        return {win, rect: {x: f.x, y: f.y, width: f.width, height: f.height}, max: win.get_maximized(), minimized: win.minimized};
    }
    _tooBig(m) {
        if (!this._alive(m.win)) return false;
        const f = m.win.get_frame_rect(), r = m.rect || this.rect(m.zone, m.screen);
        return f.width > r.width + 12 || f.height > r.height + 12;
    }
    _put(win, r) {
        const was = win.get_frame_rect(), plain = !win.minimized && !win.get_maximized();
        if (win.minimized) win.unminimize();
        if (win.get_maximized()) win.unmaximize(Meta.MaximizeFlags.BOTH);
        if (!win.allows_resize()) {              // keeps its size: into the middle of the place
            r = {x: Math.round(r.x + Math.max(0, (r.width - was.width) / 2)), y: Math.round(r.y + Math.max(0, (r.height - was.height) / 2)),
                width: was.width, height: was.height};
        }
        win.move_resize_frame(true, r.x, r.y, r.width, r.height);
        win.move_frame(true, r.x, r.y);          // for terminals, which only take whole lines
        win.raise();
        if (plain && this.animate && Main.animations_enabled) this._glide(win, was, r);
        return r;
    }
    _settle(win, r) {
        const f = win.get_frame_rect();
        if (f.x !== r.x || f.y !== r.y) win.move_resize_frame(true, r.x, r.y, r.width, r.height);
    }
    // The window is at its new place at once; only its picture travels. Programs redraw at their own pace, so the
    // scale is worked out again for every frame from the size the window really has.
    _glide(win, from, to) {
        const actor = win.get_compositor_private();
        if (!actor) return;
        if (this._moving.has(actor)) this._moving.get(actor)();
        if (from.x === to.x && from.y === to.y && from.width === to.width && from.height === to.height) return;
        const line = new Clutter.Timeline({duration: MOVE_MS});
        if (line.set_actor) line.set_actor(actor);
        const ids = [], mix = (a, b, t) => a + (b - a) * t;
        const step = t => {
            const f = win.get_frame_rect();
            const w = mix(from.width, to.width, t), h = mix(from.height, to.height, t);
            const sx = f.width ? w / f.width : 1, sy = f.height ? h / f.height : 1;
            actor.set_pivot_point(0, 0);
            actor.set_scale(sx, sy);
            actor.translation_x = mix(from.x, to.x, t) - actor.x - (f.x - actor.x) * sx;
            actor.translation_y = mix(from.y, to.y, t) - actor.y - (f.y - actor.y) * sy;
        };
        const gone = actor.connect('destroy', () => { this._moving.delete(actor); line.stop(); });
        const stop = () => {
            if (!this._moving.delete(actor)) return;
            actor.disconnect(gone);
            ids.forEach(i => line.disconnect(i));
            line.stop();
            actor.set_scale(1, 1);
            actor.translation_x = actor.translation_y = 0;
        };
        ids.push(line.connect('new-frame', () => step(EASE(line.get_progress()))));
        ids.push(line.connect('completed', stop));
        this._moving.set(actor, stop);
        step(0);
        line.start();
    }
    _later(ms, fn) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { this._timers.delete(id); fn(); return GLib.SOURCE_REMOVE; });
        this._timers.add(id);
    }

    // --- saved arrangements
    capture() {
        return this.windows().filter(w => !w.minimized).map(w => ({cls: w.get_wm_class() || '', name: this.name(w), screen: w.get_monitor(),
            zone: this.zoneOf(w), max: w.get_maximized()}));
    }
    // which window goes where; missing: names of programs that are not open
    match(saved) {
        const free = this.windows(), moves = [], missing = [], screens = this.screens().length;
        for (const s of saved) {
            const i = free.findIndex(w => (w.get_wm_class() || '') === s.cls);
            if (i < 0) { missing.push(s.name); continue; }
            const screen = s.screen < screens ? s.screen : Main.layoutManager.primaryIndex, a = this.area(screen);
            moves.push({win: free.splice(i, 1)[0], max: s.max, rect: {x: Math.round(a.x + s.zone.x * a.width), y: Math.round(a.y + s.zone.y * a.height),
                width: Math.round(s.zone.w * a.width), height: Math.round(s.zone.h * a.height)}});
        }
        return {moves, missing};
    }
}

// "Left half", "Top right quarter", in words that can be translated. _: the translation function
function describe(o, _) {
    const full = close(o.w, 1) && close(o.h, 1);
    if (full) return _("Whole screen");
    const size = [[.5, _("half")], [T, _("third")], [2 * T, _("two thirds")], [.25, _("quarter")], [1 / 6, _("sixth")]].find(([v]) => close(o.w * o.h, v));
    const across = close(o.w, 1) ? '' : close(o.x, 0) ? _("left") : close(o.x + o.w, 1) ? _("right") : _("middle");
    const down = close(o.h, 1) ? '' : close(o.y, 0) ? _("top") : close(o.y + o.h, 1) ? _("bottom") : _("middle");
    const words = [down, across === down ? '' : across, size ? size[1] : _("part")].filter(Boolean).join(' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}

module.exports = {Arranger, describe};
