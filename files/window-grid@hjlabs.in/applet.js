// Window Grid: put windows side by side from the panel. Grown out of gTile (GPL-3.0).
// One question per tab: where does this window go, how should all of them stand, what did I save.
const Atk = imports.gi.Atk;
const Clutter = imports.gi.Clutter;
const Gettext = imports.gettext;
const GLib = imports.gi.GLib;
const Gtk = imports.gi.Gtk;
const St = imports.gi.St;
const Applet = imports.ui.applet;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Tooltips = imports.ui.tooltips;
const Util = imports.misc.util;
const NK = require('./nk');
const {Arranger, describe} = require('./arranger');

const UUID = 'window-grid@hjlabs.in';
Gettext.bindtextdomain(UUID, GLib.get_home_dir() + '/.local/share/locale');
const _ = s => { const t = Gettext.dgettext(UUID, s); return t !== s ? t : Gettext.gettext(s); };
const fill = (s, ...a) => a.reduce((t, v, i) => t.split(`%${i + 1}`).join(v), s);
const count = n => n === 1 ? _("1 window") : fill(_("%1 windows"), n);

const WIDE = 380;                                 // inner width of the menu, px
const KINDS = [['grid', () => _("Even grid")], ['main', () => _("One big, others beside")],
    ['columns', () => _("Side by side")], ['rows', () => _("One above the other")]];
const ENOUGH = {w: 260, h: 150};                  // a place smaller than this is no use for a window

const MID = Clutter.ActorAlign.CENTER;

// what would happen, shown on the screen itself
class Preview {
    constructor() {
        this.actor = new St.Widget({style_class: 'wg-preview', reactive: false, visible: false});
        Main.uiGroup.add_child(this.actor);
    }
    show(r, menuActor) {
        if (menuActor.get_parent() === Main.uiGroup) Main.uiGroup.set_child_below_sibling(this.actor, menuActor);
        const a = this.actor, first = !a.visible;
        a.remove_all_transitions();
        if (first) { a.set_position(r.x, r.y); a.set_size(r.width, r.height); a.opacity = 0; a.show(); }
        a.ease({x: r.x, y: r.y, width: r.width, height: r.height, opacity: 255, duration: Main.animations_enabled ? 130 : 0,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
    }
    hide() { this.actor.remove_all_transitions(); this.actor.hide(); }
    destroy() { this.actor.destroy(); }
}

// The squares. Drag over them, or arrows, Shift+arrows and Enter.
class Squares {
    constructor(onPreview, onChoose) {
        this.onPreview = onPreview;
        this.onChoose = onChoose;
        this.cols = 6; this.rows = 4;
        this.from = this.to = null;
        this.now = null;                          // where the window is at present
        this.actor = new St.DrawingArea({style_class: 'wg-squares', reactive: true, can_focus: true, track_hover: true});
        this.actor.accessible_role = Atk.Role.PUSH_BUTTON;
        this.actor.accessible_name = _("Draw the place on the squares");
        this.actor.connect('repaint', () => this._paint());
        this.actor.connect('button-press-event', (a, e) => this._press(e));
        this.actor.connect('motion-event', (a, e) => this._motion(e));
        this.actor.connect('button-release-event', (a, e) => this._release(e));
        this.actor.connect('leave-event', () => { if (!this.device && !this.keys) this.clear(); return Clutter.EVENT_PROPAGATE; });
        this.actor.connect('key-press-event', (a, e) => this._key(e));
        this.actor.connect('key-focus-in', () => { this.keys = true; if (!this.to) this._set([0, 0], [0, 0]); });
        this.actor.connect('key-focus-out', () => { this.keys = false; this.clear(); });
    }
    setUp(cols, rows, w, h, now) {
        this.cols = cols; this.rows = rows; this.now = now;
        this.actor.set_size(w, h);
        this.clear();
        this.actor.queue_repaint();              // the dashed line may have moved
    }
    clear() { this._drop(); this._set(null, null); }
    zone() {
        if (!this.to) return null;
        const [a, b] = [this.from, this.to], x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
        return {x: x / this.cols, y: y / this.rows, w: (Math.abs(a[0] - b[0]) + 1) / this.cols, h: (Math.abs(a[1] - b[1]) + 1) / this.rows};
    }
    size() { return [Math.abs(this.from[0] - this.to[0]) + 1, Math.abs(this.from[1] - this.to[1]) + 1]; }
    _set(from, to) {
        const same = (a, b) => a === b || (a && b && a[0] === b[0] && a[1] === b[1]);
        if (same(from, this.from) && same(to, this.to)) return;
        this.from = from; this.to = to;
        this.actor.queue_repaint();
        this.onPreview(this.zone());
    }
    _cell(e) {                                    // also outside: the nearest one; second result: how far outside
        const [sx, sy] = e.get_coords(), [x0, y0] = this.actor.get_transformed_position(), [w, h] = this.actor.get_size();
        const x = sx - x0, y = sy - y0, put = (v, n) => Math.max(0, Math.min(n - 1, Math.floor(v * n)));
        return [[put(x / w, this.cols), put(y / h, this.rows)], Math.max(-x, x - w, -y, y - h)];
    }
    _press(e) {
        if (e.get_button() !== 1) return Clutter.EVENT_PROPAGATE;
        this.device = e.get_device();
        this.device.grab(this.actor);
        const [c] = this._cell(e);
        this._set(c, c);
        return Clutter.EVENT_STOP;
    }
    _motion(e) {
        const [c] = this._cell(e);
        this._set(this.device ? this.from : c, c);
        return Clutter.EVENT_STOP;
    }
    _release(e) {
        if (!this.device) return Clutter.EVENT_PROPAGATE;
        this._drop();
        const [, outside] = this._cell(e), zone = this.zone();
        if (outside > 40) this.clear();           // let go far away: changed their mind
        else this.onChoose(zone);
        return Clutter.EVENT_STOP;
    }
    _drop() { if (this.device) { this.device.ungrab(); this.device = null; } }
    _key(e) {
        const k = e.get_key_symbol(), d = {[Clutter.KEY_Left]: [-1, 0], [Clutter.KEY_Right]: [1, 0], [Clutter.KEY_Up]: [0, -1], [Clutter.KEY_Down]: [0, 1]}[k];
        if (d) {
            const at = this.to || [0, 0];
            const to = [Math.max(0, Math.min(this.cols - 1, at[0] + d[0])), Math.max(0, Math.min(this.rows - 1, at[1] + d[1]))];
            this._set(e.get_state() & Clutter.ModifierType.SHIFT_MASK ? this.from || to : to, to);
            return Clutter.EVENT_STOP;
        }
        if ([Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(k) && this.to) {
            this.onChoose(this.zone());
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
    _paint() {
        const cr = this.actor.get_context(), [w, h] = this.actor.get_surface_size(), n = this.actor.get_theme_node();
        const c = n.get_foreground_color(), ui = global.ui_scale, cw = w / this.cols, ch = h / this.rows, pad = 2 * ui;
        const colour = a => cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, a);
        const box = (x, y, bw, bh, r) => {
            cr.newSubPath();
            cr.arc(x + bw - r, y + r, r, -Math.PI / 2, 0); cr.arc(x + bw - r, y + bh - r, r, 0, Math.PI / 2);
            cr.arc(x + r, y + bh - r, r, Math.PI / 2, Math.PI); cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
            cr.closePath();
        };
        for (let i = 0; i < this.cols; i++) {
            for (let j = 0; j < this.rows; j++) { colour(.16); box(i * cw + pad, j * ch + pad, cw - 2 * pad, ch - 2 * pad, 4 * ui); cr.fill(); }
        }
        const z = this.zone();
        if (z) { colour(.85); box(z.x * w + pad, z.y * h + pad, z.w * w - 2 * pad, z.h * h - 2 * pad, 5 * ui); cr.fill(); }
        if (this.now) {
            const l = v => Math.max(0, Math.min(1, v)), x = l(this.now.x) * w, y = l(this.now.y) * h;
            const bw = l(this.now.x + this.now.w) * w - x, bh = l(this.now.y + this.now.h) * h - y;
            if (bw > 12 * ui && bh > 12 * ui) {
                colour(.75); cr.setLineWidth(1.5 * ui); cr.setDash([4 * ui, 3 * ui], 0);
                box(x + pad, y + pad, bw - 2 * pad, bh - 2 * pad, 5 * ui); cr.stroke();
            }
        }
        cr.$dispose();
    }
}

class WindowGrid extends Applet.IconApplet {
    constructor(metadata, orientation, panelHeight, id) {
        super(orientation, panelHeight, id);
        this.setAllowedLayout(Applet.AllowedLayout.BOTH);
        this.set_applet_icon_symbolic_path(metadata.path + '/icons/window-grid-symbolic.svg');
        this.set_applet_tooltip(_("Arrange windows"));
        this.id = id;
        this.arranger = new Arranger();
        this.preview = new Preview();
        this.undoStack = [];
        this.tab = 'one';
        this.target = null;
        this.screen = 0;
        this.filled = null;                       // {layout, places: Map(zone number -> window)}

        this.settings = new Settings.AppletSettings(this, UUID, id);
        const look = () => { this.arranger.gap = this.gap; this.arranger.animate = this.animate; };
        for (const k of ['gap', 'animate']) this.settings.bind(k, k, look);
        this.settings.bind('columns', 'columns');
        this.settings.bind('rows', 'rows');
        this.settings.bind('saved', 'saved');
        look();
        for (const k of ['open', 'grid', 'main', 'undo']) this.settings.bind('key-' + k, 'key_' + k, () => this._bindKeys());
        this._bindKeys();

        this.menuManager = new PopupMenu.PopupMenuManager(this);
        this._makeMenu(orientation);
    }
    on_orientation_changed(orientation) {
        this.menu.destroy();
        this._makeMenu(orientation);
    }
    on_applet_clicked() { this._toggle(false); }
    on_applet_removed_from_panel() {
        for (const k of ['open', 'grid', 'main', 'undo']) Main.keybindingManager.removeHotKey(`${UUID}-${k}-${this.id}`);
        this.menu.destroy();
        this.preview.destroy();
        this.arranger.destroy();
        this.settings.finalize();
    }
    _bindKeys() {
        const here = () => { const w = this.arranger.windows().find(x => !x.minimized); return w ? w.get_monitor() : Main.layoutManager.primaryIndex; };
        const act = {open: () => this._toggle(true), grid: () => this._arrange('grid', here()), main: () => this._arrange('main', here()), undo: () => this._undo()};
        for (const k of Object.keys(act)) {
            const name = `${UUID}-${k}-${this.id}`;
            Main.keybindingManager.removeHotKey(name);
            if (this['key_' + k]) Main.keybindingManager.addHotKey(name, this['key_' + k], act[k]);
        }
    }

    // --- the menu
    _makeMenu(orientation) {
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this.menuManager.addMenu(this.menu);
        this.menu.box.add_style_class_name('nk-menu');
        this.menu.box.add_style_class_name('wg-menu');
        const hold = (actor, cls) => { const i = NK.host(cls); i.addActor(actor, {expand: true, span: -1}); this.menu.addMenuItem(i); return i; };

        this.hero = new NK.Hero({icon: 'view-grid-symbolic'});
        this.menu.addMenuItem(this.hero.item);
        this.screenBox = new St.BoxLayout();
        this.screenItem = hold(this.screenBox, 'wg-screens');
        this.tabs = new NK.Segmented([{id: 'one', label: _("One window")}, {id: 'all', label: _("All windows")}, {id: 'saved', label: _("Saved")}],
            this.tab, t => { this.tab = t; this._refresh(); });
        this.tabItem = this.tabs.asItem();
        this.menu.addMenuItem(this.tabItem);
        this.panes = {};
        for (const p of ['one', 'all', 'saved']) {
            const box = new St.BoxLayout({vertical: true, style_class: 'wg-pane'});
            this.panes[p] = {box, item: hold(box, 'wg-pane-item')};
        }
        this._makeOne();

        this.noteBox = new St.BoxLayout({style_class: 'nk-card wg-note'});
        this.note = NK.wrapLabel('', 'wg-note-text');
        this.note.x_expand = true;
        this.noteBox.add_child(this.note);
        this.undoButton = NK.button({label: _("Undo"), icon: 'edit-undo-symbolic', onClick: () => this._undo()});
        this.noteBox.add_child(this.undoButton);
        this.noteItem = hold(this.noteBox, 'wg-note-item');
        this.noteItem.actor.hide();
        this.menu.addMenuItem(NK.footer(this.menu, [{label: _("Settings"), icon: 'preferences-system-symbolic',
            onClick: () => Util.spawn(['xlet-settings', 'applet', UUID, '-i', String(this.id)])}]));

        this.menu.connect('open-state-changed', (m, open) => { if (!open) this._closed(); });
    }
    _makeOne() {
        const box = this.panes.one.box;
        this.strip = new St.BoxLayout({vertical: true, style_class: 'wg-strip'});
        this.layoutBox = new St.BoxLayout({vertical: true, style_class: 'wg-layouts'});
        this.squares = new Squares(zone => this._drawn(zone), zone => this._place(zone));
        const row = new St.BoxLayout({style_class: 'wg-draw'}), words = new St.BoxLayout({vertical: true, y_align: MID, x_expand: true, style_class: 'wg-words'});
        this.drawTitle = NK.wrapLabel('', 'nk-row-title wg-draw-title');
        this.drawHint = NK.wrapLabel('', 'nk-sub');
        words.add_child(this.drawTitle);
        words.add_child(this.drawHint);
        row.add_child(new St.Bin({child: this.squares.actor, y_align: St.Align.MIDDLE}));
        row.add_child(words);
        box.add_child(this.strip);
        box.add_child(NK.label(_("Click a place"), 'nk-section-title wg-heading'));
        box.add_child(this.layoutBox);
        box.add_child(NK.label(_("Or draw your own"), 'nk-section-title wg-heading'));
        box.add_child(row);
    }
    _toggle(byKey) {
        if (this.menu.isOpen) { this.menu.close(); return; }
        const all = this.arranger.windows();      // before the menu takes the focus
        this.target = all.find(w => !w.minimized) || all[0] || null;
        this.screen = this.target ? this.target.get_monitor() : Main.layoutManager.primaryIndex;
        this.filled = null;
        this.noteItem.actor.hide();
        this._refresh();
        this.menu.open();
        if (byKey) this._focusFirst();
    }
    _focusFirst() {
        const box = this.panes[this.tab].box;
        if (this.tab === 'one' && this.firstPlace) this.firstPlace.grab_key_focus();
        else if (box.mapped && box.navigate_focus(null, Gtk.DirectionType.TAB_FORWARD, false)) return;
        else if (this.tab !== 'one') this.tabs.buttons[this.tab].grab_key_focus();
    }
    _closed() {
        this.squares.clear();
        this.preview.hide();
    }
    _refresh() {
        const a = this.arranger, n = a.screens().length, all = a.windows();
        this.preview.hide();
        // what is rebuilt below may hold the focus, and a menu without focus closes
        const focus = global.stage.key_focus, inside = focus && focus !== this.squares.actor &&
            (this.screenBox.contains(focus) || Object.values(this.panes).some(p => p.box.contains(focus)));
        if (inside) this.menu.actor.grab_key_focus();
        if (this.screen >= n) this.screen = Main.layoutManager.primaryIndex;
        if (!all.includes(this.target)) this.target = all[0] || null;
        this.screenBox.destroy_all_children();
        this.screenItem.actor.visible = n > 1 && this.tab !== 'saved' && all.length > 0;
        if (n > 1) {
            let other = 1;
            const at = i => Main.layoutManager.monitors[i] ? Main.layoutManager.monitors[i].x : i;      // in the order they stand
            const names = a.screens().sort((i, j) => at(i) - at(j)).map(i => ({id: i, label: i === Main.layoutManager.primaryIndex ? _("Main screen") : fill(_("Screen %1"), ++other),
                icon: a.isTall(i) ? 'phone-symbolic' : 'video-display-symbolic'}));
            this.screenBox.add_child(new NK.Segmented(names, this.screen, i => { this.screen = i; this.filled = null; this._refresh(); }).actor);
        }
        for (const p of Object.keys(this.panes)) this.panes[p].item.actor.visible = p === this.tab && (all.length > 0 || p === 'saved');
        this._heroNow(all);
        if (this.tab === 'one') this._fillOne(all);
        else if (this.tab === 'all') this._fillAll();
        else this._fillSaved(all);
    }
    _heroNow(all) {
        const here = this.arranger.shown(this.screen).length, app = this.target && this.arranger.app(this.target);
        let icon = null, title, subtitle;
        if (!all.length) { title = _("No open windows"); subtitle = _("Open a program, then choose its place here"); }
        else if (this.tab === 'one') { title = fill(_("Place %1"), this.arranger.name(this.target)); subtitle = this.target.get_title(); icon = app; }
        else if (this.tab === 'all') { title = here ? fill(_("Arrange %1"), count(here)) : _("No windows on this screen"); subtitle = _("Minimized windows stay where they are"); }
        else { title = _("Saved arrangements"); subtitle = _("Puts the open windows back in their places"); }
        this.hero.set({title, subtitle: subtitle === title ? '' : subtitle});
        this.hero.badge.child = icon ? icon.create_icon_texture(28 * global.ui_scale) : NK.icon('view-grid-symbolic', 24, 'nk-hero-icon');
    }

    // --- tab 1: one window
    _fillOne(all) {
        this.strip.destroy_all_children();
        if (!all.length) return;
        this.strip.visible = all.length > 1;
        let line;
        all.slice(0, 24).forEach((w, i) => {
            if (i % 8 === 0) this.strip.add_child(line = new St.BoxLayout({style_class: 'wg-strip-line'}));
            const app = this.arranger.app(w), b = new St.Button({style_class: 'wg-window', can_focus: true, reactive: true, track_hover: true,
                child: app ? app.create_icon_texture(24 * global.ui_scale) : NK.icon('application-x-executable-symbolic', 24)});
            b.accessible_name = this.arranger.name(w);
            b.tip = new Tooltips.Tooltip(b, w.get_title() || this.arranger.name(w));
            b.change_style_pseudo_class('selected', w === this.target);
            if (w.minimized) b.add_style_class_name('wg-minimized');
            b.connect('clicked', () => { this.target = w; this._refresh(); });
            line.add_child(b);
        });
        this._fillLayouts();
        const tall = this.arranger.isTall(this.screen), long = this.columns, short = this.rows, area = this.arranger.area(this.screen), s = global.ui_scale;
        const h = (tall ? 180 : 126) * s, w = Math.round(Math.min(230 * s, h * area.width / area.height));
        const now = !this.target.minimized && this.target.get_monitor() === this.screen ? this.arranger.zoneOf(this.target) : null;
        this.squares.setUp(tall ? short : long, tall ? long : short, w, h, now);
        this._drawn(null);
    }
    _fillLayouts() {
        this.layoutBox.destroy_all_children();
        this.firstPlace = null;
        const layouts = this.arranger.layouts(this.screen), tall = this.arranger.isTall(this.screen), s = global.ui_scale;
        const perRow = tall ? 6 : 3, w = (tall ? 47 : 114) * s, h = (tall ? 89 : 64) * s;
        let row;
        layouts.forEach((l, i) => {
            if (i % perRow === 0) this.layoutBox.add_child(row = new St.BoxLayout({style_class: 'wg-row'}));
            const card = new St.Widget({style_class: 'wg-layout', width: w, height: h, layout_manager: new Clutter.FixedLayout()});
            l.zones.forEach((zone, n) => {
                const b = new St.Button({style_class: 'wg-zone', can_focus: true, reactive: true, track_hover: true});
                this._at(b, zone, w, h);
                b.accessible_name = describe(zone, _);
                const placed = this.filled && this.filled.layout === l.id && this.filled.places.get(n);
                if (placed) {
                    const app = this.arranger.app(placed);
                    b.add_style_class_name('wg-taken');
                    if (app) b.child = app.create_icon_texture(18 * s);
                }
                const show = () => { this.preview.show(this.arranger.rect(zone, this.screen), this.menu.actor); };
                b.connect('notify::hover', () => { if (b.hover) show(); else this.preview.hide(); });
                b.connect('key-focus-in', show);
                b.connect('key-focus-out', () => this.preview.hide());
                b.connect('clicked', () => this._place(zone, l.id, n));
                card.add_child(b);
                if (!this.firstPlace) this.firstPlace = b;
            });
            row.add_child(card);
        });
    }
    _at(actor, zone, w, h) {                      // a place in a small picture, 3 px between neighbours
        const g = 3 * global.ui_scale, x = Math.round(zone.x * (w + g)), y = Math.round(zone.y * (h + g));
        actor.set_position(x, y);
        actor.set_size(Math.round((zone.x + zone.w) * (w + g) - g) - x, Math.round((zone.y + zone.h) * (h + g) - g) - y);
    }
    _drawn(zone) {
        if (!zone) {
            this.preview.hide();
            this.drawTitle.text = _("Drag over the squares");
            this.drawHint.text = _("The dashed line is where the window is now");
            return;
        }
        const [c, r] = this.squares.size(), px = this.arranger.rect(zone, this.screen);
        this.drawTitle.text = zone.w === 1 && zone.h === 1 ? _("Whole screen") : fill(_("%1 wide, %2 high"), c, r);
        this.drawHint.text = `${px.width} × ${px.height}`;
        this.preview.show(px, this.menu.actor);
    }
    _place(zone, layout, n) {
        const win = this.target;
        if (!win || !zone) return;
        const name = this.arranger.name(win);
        this._move([{win, zone, screen: this.screen}], fill(_("%1: %2"), name, describe(zone, _)));
        if (layout === undefined) { this.filled = null; this._refresh(); return; }
        if (!this.filled || this.filled.layout !== layout) this.filled = {layout, places: new Map()};
        const places = this.filled.places;
        for (const [k, w] of places) if (w === win) places.delete(k);
        places.set(n, win);
        // places left: the next window is ready to be put there
        const zones = this.arranger.layouts(this.screen).find(l => l.id === layout).zones;
        const next = this.arranger.windows().find(w => ![...places.values()].includes(w) && !w.minimized);
        if (places.size < zones.length && next) this.target = next;
        const focus = global.stage.key_focus, key = focus && focus.has_key_focus() && !focus.hover && this.layoutBox.contains(focus);
        this._refresh();
        if (key) this._focusFirst();
    }

    // --- tab 2: all windows on this screen
    _fillAll() {
        const box = this.panes.all.box, a = this.arranger, wins = a.shown(this.screen), s = global.ui_scale;
        box.destroy_all_children();
        if (!wins.length) return;
        const tall = a.isTall(this.screen), area = a.area(this.screen), w = (tall ? 84 : 160) * s, h = Math.round(w * area.height / area.width);
        const seen = new Set();                   // two windows: three of the four would be the same
        const kinds = KINDS.map(([kind, title]) => ({kind, title, zones: a.arrangement(kind, wins.length, this.screen)}))
            .filter(k => { const id = JSON.stringify(k.zones); return !seen.has(id) && seen.add(id); });
        if (kinds.length === 1) kinds[0].title = () => _("Fill the screen");
        else if (wins.length === 2) { kinds[0].title = KINDS[a.isTall(this.screen) ? 3 : 2][1]; kinds[1].title = KINDS[a.isTall(this.screen) ? 2 : 3][1]; }
        let row;
        kinds.forEach(({kind, title, zones}, i) => {
            if (i % 2 === 0) box.add_child(row = new St.Widget({x_expand: true, layout_manager: new Clutter.BoxLayout({homogeneous: true, spacing: 10 * s})}));
            const small = zones.some(zone => { const r = a.rect(zone, this.screen); return r.width < ENOUGH.w || r.height < ENOUGH.h; });
            const picture = new St.Widget({style_class: 'wg-picture', width: w, height: h, layout_manager: new Clutter.FixedLayout()});
            zones.forEach((zone, n) => {
                const part = new St.Bin({style_class: 'wg-part'}), app = a.app(wins[n]);
                this._at(part, zone, w, h);
                const room = Math.min(part.width, part.height);
                if (app && room > 22 * s) part.child = app.create_icon_texture(18 * s);
                picture.add_child(part);
            });
            const inner = new St.BoxLayout({vertical: true, style_class: 'wg-card-box'});
            inner.add_child(new St.Bin({child: picture}));
            inner.add_child(NK.label(title(), 'wg-card-title', {x_align: MID}));
            if (small) inner.add_child(NK.label(fill(_("Too small for %1"), count(wins.length)), 'nk-sub', {x_align: MID}));
            const b = new St.Button({style_class: 'wg-card', can_focus: !small, reactive: !small, track_hover: true, x_expand: true, child: inner});
            b.accessible_name = title();
            if (small) b.opacity = 120;
            b.connect('clicked', () => this._arrange(kind, this.screen));
            row.add_child(b);
        });
    }
    _arrange(kind, screen) {
        const wins = this.arranger.shown(screen);
        if (!wins.length) return;
        const zones = this.arranger.arrangement(kind, wins.length, screen);
        this._move(wins.map((win, i) => ({win, zone: zones[i], screen})), fill(_("Arranged %1"), count(wins.length)));
    }

    // --- tab 3: saved
    _fillSaved(all) {
        const box = this.panes.saved.box, saved = this.saved || [];
        box.destroy_all_children();
        if (!saved.length) {
            const hint = NK.wrapLabel(_("Nothing saved yet. Put your windows where you like them, then keep that arrangement here."), 'nk-sub wg-hint');
            box.add_child(hint);
        }
        saved.forEach((entry, i) => {
            const row = new St.BoxLayout({style_class: 'wg-saved'}), text = new St.BoxLayout({vertical: true, y_align: MID});
            text.add_child(NK.label(entry.name, 'nk-row-title'));
            text.add_child(NK.label(count(entry.windows.length) + (entry.date ? ', ' + entry.date : ''), 'nk-sub'));
            const b = new St.Button({style_class: 'wg-restore', can_focus: true, reactive: true, track_hover: true, x_expand: true, x_fill: true,
                x_align: St.Align.START, child: text});
            b.accessible_name = entry.name;
            b.connect('clicked', () => this._restore(entry));
            row.add_child(b);
            row.add_child(NK.button({icon: 'edit-delete-symbolic', tip: _("Remove"), cls: 'nk-quiet', onClick: () => this._remove(i)}));
            box.add_child(row);
        });
        const keep = NK.button({label: _("Save how the windows are now"), icon: 'list-add-symbolic', onClick: () => this._save()});
        const any = all.some(w => !w.minimized);
        keep.reactive = keep.can_focus = any;
        if (!any) keep.opacity = 110;
        box.add_child(keep);
    }
    _save() {
        const windows = this.arranger.capture(), names = [...new Set(windows.map(w => w.name))];
        if (!windows.length) return;
        const name = names.length > 2 ? fill(_("%1, %2 and %3 more"), names[0], names[1], names.length - 2) : names.join(' + ');
        const old = this.saved || [];
        this.saved = [{name, date: GLib.DateTime.new_now_local().format('%-d %b, %H:%M'), windows}, ...old];
        this._say(fill(_("Saved: %1"), name), () => { this.saved = old; });
        this._refresh();
    }
    _remove(i) {
        const old = this.saved, name = old[i].name;
        this.saved = old.filter((e, n) => n !== i);
        this._say(fill(_("Removed: %1"), name), () => { this.saved = old; });
        this._refresh();
    }
    _restore(entry) {
        const {moves, missing} = this.arranger.match(entry.windows), gone = [...new Set(missing)];
        const not = gone.length ? fill(_("Not open: %1"), gone.join(', ')) : '';
        if (!moves.length) { this._say(not, null); return; }
        this._move(moves, [fill(_("Put back %1"), count(moves.length)), not].filter(Boolean).join('. '));
    }

    // --- doing and undoing
    _move(moves, text) {
        const undo = this.arranger.move(moves, tooBig => {
            if (tooBig.length && this.undoStack[this.undoStack.length - 1] === undo)
                this.note.text = `${text}. ${fill(_("%1 cannot get that small, so it overlaps"), [...new Set(tooBig.map(w => this.arranger.name(w)))].join(', '))}`;
        });
        this._say(text, undo);
    }
    _say(text, undo) {
        if (undo) {
            this.undoStack.push(undo);
            if (this.undoStack.length > 20) this.undoStack.shift();
        }
        this.note.text = text;
        this.undoButton.visible = !!undo;
        this.noteItem.actor.show();
    }
    _undo() {
        const undo = this.undoStack.pop();
        if (!undo) return;
        undo();
        this.filled = null;
        this.note.text = this.undoStack.length ? _("Undone. Press again for the step before") : _("Undone");
        this.undoButton.visible = this.undoStack.length > 0;
        if (this.menu.isOpen) this._refresh();
    }
}

function main(metadata, orientation, panelHeight, id) { return new WindowGrid(metadata, orientation, panelHeight, id); }
