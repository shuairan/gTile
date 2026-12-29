// Neon kit: the few building blocks all redesigned applets share, so that the same thing looks and
// works the same everywhere. Sizes and neutral colours are in stylesheet.css (works with any theme);
// the Neon-Grid theme adds its accents to the same classes. The rules behind it: SPEC.md.
const Atk = imports.gi.Atk;
const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const Pango = imports.gi.Pango;
const St = imports.gi.St;
const PopupMenu = imports.ui.popupMenu;
const Tooltips = imports.ui.tooltips;

const MID = Clutter.ActorAlign.CENTER;

// a place for extra controls that takes no room while it is empty
function slot() {
    const box = new St.BoxLayout({y_align: MID, style_class: 'nk-trailing', visible: false});
    box.connect('actor-added', () => box.show());
    box.connect('actor-removed', () => { box.visible = box.get_n_children() > 0; });
    return box;
}

function label(text, cls, params) {
    const l = new St.Label(Object.assign({text: text || '', style_class: cls || '', y_align: MID}, params || {}));
    l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return l;
}

// a label that wraps instead of being cut; give it a width with the nk-wrap class or a style
function wrapLabel(text, cls) {
    const l = label(text, cls);
    l.clutter_text.line_wrap = true;
    l.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    l.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return l;
}

// icon: a symbolic icon name, or a GIcon
function icon(what, size, cls) {
    const p = {icon_type: St.IconType.SYMBOLIC, icon_size: size || 16, style_class: cls || 'nk-icon', y_align: MID};
    if (typeof what === 'string') p.icon_name = what;
    else p.gicon = what;
    return new St.Icon(p);
}

function setIcon(actor, what) {
    if (typeof what === 'string') actor.icon_name = what;
    else actor.gicon = what;
}

function show(actor, text) {           // an empty text takes no room
    actor.text = text || '';
    actor.visible = !!text;
}

// A menu item that only holds other actors. St greys out everything inside an item that is not
// reactive; what is shown here is information, not a disabled command, so that is undone.
function host(cls) {
    const item = new PopupMenu.PopupBaseMenuItem({reactive: false});
    item.actor.remove_style_pseudo_class('insensitive');
    item.actor.add_style_class_name('nk-item');
    item.actor.add_style_class_name('nk-host');
    if (cls) item.actor.add_style_class_name(cls);
    return item;
}

// The answer to the question the menu was opened with: icon, one big line, one quiet line, and at the
// right either a value or a control (hero.trailing).
class Hero {
    constructor(params) {
        params = params || {};
        this.item = host('nk-hero-item');
        this.actor = this.item.actor;
        this.box = new St.BoxLayout({style_class: 'nk-hero'});
        this.icon = icon(params.icon || 'xsi-dialog-information', 24, 'nk-hero-icon');
        this.badge = new St.Bin({style_class: 'nk-badge', child: this.icon, y_align: St.Align.MIDDLE});
        const text = new St.BoxLayout({vertical: true, x_expand: true, y_align: MID, style_class: 'nk-hero-text'});
        this.title = label('', 'nk-title');
        this.subtitle = label('', 'nk-sub');
        text.add_child(this.title);
        text.add_child(this.subtitle);
        this.value = label('', 'nk-value');
        this.trailing = slot();
        this.box.add_child(this.badge);
        this.box.add_child(text);
        this.box.add_child(this.value);
        this.box.add_child(this.trailing);
        this.item.addActor(this.box, {expand: true, span: -1});
        this.set(params);
    }
    // level: '' | 'good' | 'warn' | 'bad'. Never the only sign: say it in the text too.
    set({icon: i, title, subtitle, value, level} = {}) {
        if (i !== undefined) setIcon(this.icon, i);
        if (title !== undefined) show(this.title, title);
        if (subtitle !== undefined) show(this.subtitle, subtitle);
        if (value !== undefined) show(this.value, value);
        if (level !== undefined) setLevel(this.box, level);
    }
}

function setLevel(actor, level) {
    for (const l of ['good', 'warn', 'bad']) {
        if (l === level) actor.add_style_class_name(`nk-${l}`);
        else actor.remove_style_class_name(`nk-${l}`);
    }
}

// The small heading of a group, optionally with a quiet text or a control at the right.
class Section {
    constructor(title, trailing) {
        this.item = host('nk-section-item');
        this.actor = this.item.actor;
        const box = new St.BoxLayout({style_class: 'nk-section'});
        this.title = label(title, 'nk-section-title', {x_expand: true});
        box.add_child(this.title);
        if (trailing && trailing.add_style_class_name) this.trailing = trailing;
        else { this.trailing = label('', 'nk-section-note'); show(this.trailing, trailing); }
        box.add_child(this.trailing);
        this.item.addActor(box, {expand: true, span: -1});
    }
}

// A line of a list that does something when clicked: icon, name, quiet second line, value at the right.
// selected: the one in use; it is marked with a tick, not only with a colour. activate: fn(row).
// keepOpen: the menu stays open, so that the effect is seen where it was asked for.
class Row extends PopupMenu.PopupBaseMenuItem {
    _init(params) {
        params = params || {};
        super._init({reactive: !!params.activate});
        this._keepOpen = !!params.keepOpen;
        this.actor.add_style_class_name('nk-item');
        this.actor.add_style_class_name('nk-row');
        if (!params.activate) {
            this.actor.remove_style_pseudo_class('insensitive');
            this.actor.add_style_class_name('nk-static');
        }
        this.box = new St.BoxLayout({style_class: 'nk-row-box'});
        this.icon = icon(params.icon || '', params.iconSize || 18, 'nk-row-icon');
        this.icon.visible = !!params.icon;
        const text = new St.BoxLayout({vertical: true, x_expand: true, y_align: MID});
        this.label = label('', 'nk-row-title');
        this.subtitle = label('', 'nk-sub');
        text.add_child(this.label);
        text.add_child(this.subtitle);
        this.value = label('', 'nk-row-value');
        this.trailing = slot();
        this.tick = icon('object-select-symbolic', 16, 'nk-tick');
        for (const a of [this.icon, text, this.value, this.trailing, this.tick]) this.box.add_child(a);
        this.addActor(this.box, {expand: true, span: -1});
        this.actor.label_actor = this.label;
        this.set(Object.assign({title: '', subtitle: '', value: '', selected: false}, params));
        if (params.activate) this.connect('activate', () => params.activate(this));
    }
    activate(event, keepMenu) {
        super.activate(event, keepMenu || this._keepOpen);
    }
    set({icon: i, title, subtitle, value, selected, level} = {}) {
        if (i !== undefined) { setIcon(this.icon, i); this.icon.visible = !!i; }
        if (title !== undefined) this.label.text = title;
        if (subtitle !== undefined) show(this.subtitle, subtitle);
        if (value !== undefined) show(this.value, value);
        if (level !== undefined) setLevel(this.box, level);
        if (selected !== undefined) {
            this.tick.visible = selected;
            this.actor.change_style_pseudo_class('selected', selected);
            if (selected) this.actor.add_accessible_state(Atk.StateType.CHECKED);
            else this.actor.remove_accessible_state(Atk.StateType.CHECKED);
        }
    }
}

// A real button: at least 36 px high, hover and focus visible. label and/or icon; icon only needs a tip.
function button({label: text, icon: i, tip, cls, onClick, iconSize}) {
    const box = new St.BoxLayout({style_class: 'nk-button-box', x_align: MID});
    const b = new St.Button({style_class: `nk-button ${text ? '' : 'nk-icon-button'} ${cls || ''}`, can_focus: true,
        reactive: true, track_hover: true, child: box, y_align: MID, y_fill: true});
    if (i) { b.icon = icon(i, iconSize || 16); box.add_child(b.icon); }
    if (text) { b.labelActor = label(text, ''); box.add_child(b.labelActor); }
    b.accessible_name = text || tip || '';
    if (tip) b.tip = new Tooltips.Tooltip(b, tip);
    if (onClick) b.connect('clicked', () => onClick(b));
    return b;
}

// Two to five choices side by side, all visible, exactly one in use. options: [{id, label, icon, tip}]
class Segmented {
    constructor(options, current, onSelect) {
        this.actor = new St.Widget({style_class: 'nk-segmented', x_expand: true,
            layout_manager: new Clutter.BoxLayout({homogeneous: true, spacing: 4})});
        this.buttons = {};
        for (const o of options) {
            const box = new St.BoxLayout({vertical: !!o.icon, style_class: 'nk-segment-box', x_align: MID, y_align: MID});
            if (o.icon) box.add_child(new St.Bin({child: icon(o.icon, 18)}));
            box.add_child(label(o.label, '', {x_align: MID}));
            const b = new St.Button({style_class: 'nk-segment', can_focus: true, reactive: true, track_hover: true,
                x_expand: true, child: box});
            b.accessible_role = Atk.Role.RADIO_BUTTON;
            b.accessible_name = o.label;
            if (o.tip) b.tip = new Tooltips.Tooltip(b, o.tip);
            b.connect('clicked', () => {
                if (this.current === o.id) return;
                this.select(o.id);                 // shown at once; the caller corrects it if it fails
                onSelect(o.id);
            });
            this.buttons[o.id] = b;
            this.actor.add_child(b);
        }
        this.select(current);
    }
    select(id) {
        this.current = id;
        for (const [k, b] of Object.entries(this.buttons)) b.change_style_pseudo_class('selected', k === String(id));
    }
    asItem() {
        const item = host();
        item.addActor(this.actor, {expand: true, span: -1});
        return item;
    }
}

// A thin bar, 0..1. level as in Hero.
class Meter {
    constructor(fraction, level) {
        this.actor = new St.DrawingArea({style_class: 'nk-meter', x_expand: true, y_align: MID});
        this.actor.connect('repaint', a => this._paint(a));
        this.set(fraction || 0, level || '');
    }
    set(fraction, level) {
        this.fraction = Math.max(0, Math.min(1, fraction || 0));
        if (level !== undefined) setLevel(this.actor, level);
        this.actor.queue_repaint();
    }
    _paint(area) {
        const cr = area.get_context(), [w, h] = area.get_surface_size(), n = area.get_theme_node(), r = h / 2;
        const bar = (width, c, alpha) => {
            cr.newSubPath();
            cr.arc(r, r, r, Math.PI / 2, 3 * Math.PI / 2);
            cr.arc(Math.max(r, width - r), r, r, -Math.PI / 2, Math.PI / 2);
            cr.closePath();
            cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, c.alpha / 255 * alpha);
            cr.fill();
        };
        const c = n.get_foreground_color();
        bar(w, c, 0.18);
        if (this.fraction > 0) bar(Math.max(h, w * this.fraction), c, 1);
        cr.$dispose();
    }
    asItem() {
        const item = host('nk-meter-item');
        item.addActor(this.actor, {expand: true, span: -1});
        return item;
    }
}

// Icon, slider and the value as a number. The slider is an existing PopupSliderMenuItem; the number is
// returned so that the caller can set it. iconButton: an actor used instead of the plain icon (mute).
function dressSlider(item, {icon: i, iconButton}) {
    item.removeActor(item._slider);
    item.actor.add_style_class_name('nk-item');
    item.actor.add_style_class_name('nk-slider-item');
    const lead = iconButton || icon(i, 18, 'nk-row-icon');
    const value = label('');
    const place = new St.Bin({style_class: 'nk-slider-value', x_align: St.Align.END, child: value});
    // one box: the menu would otherwise line the parts up with the columns of other items
    const box = new St.BoxLayout({style_class: 'nk-slider-box'});
    item._slider.x_expand = true;
    item._slider.y_align = MID;
    place.y_align = St.Align.MIDDLE;
    for (const a of [lead, item._slider, place]) box.add_child(a);
    item.addActor(box, {expand: true, span: -1});
    return value;
}

// Nothing to show: say so, and say what would appear here.
class Empty {
    constructor(i, title, hint) {
        this.item = host('nk-empty-item');
        this.actor = this.item.actor;
        const box = new St.BoxLayout({vertical: true, style_class: 'nk-empty'});
        box.add_child(new St.Bin({child: icon(i, 32, 'nk-empty-icon')}));
        this.title = label(title, 'nk-empty-title', {x_align: MID});
        this.hint = wrapLabel(hint, 'nk-empty-hint');
        this.hint.x_align = MID;
        this.hint.clutter_text.line_alignment = Pango.Alignment.CENTER;
        this.hint.visible = !!hint;
        box.add_child(this.title);
        box.add_child(this.hint);
        this.item.addActor(box, {expand: true, span: -1});
    }
}

// The last line of every menu: rarely used commands, quiet, always in the same place.
// actions: [{label, icon, tip, onClick}]; the menu closes, then onClick runs. The first gets its
// label, the others are icon buttons at the right.
function footer(menu, actions) {
    const item = host('nk-footer-item');
    const box = new St.BoxLayout({style_class: 'nk-footer'});
    item.buttons = actions.map((a, n) => {
        const b = button({label: n === 0 ? a.label : null, icon: a.icon, tip: n === 0 ? null : (a.tip || a.label), cls: 'nk-quiet',
            onClick: () => { menu.close(); a.onClick(); }});
        if (n === 1) box.add_child(new St.Widget({x_expand: true}));
        box.add_child(b);
        return b;
    });
    item.addActor(box, {expand: true, span: -1});
    return item;
}

// 135 minutes -> "2 h 15 min"
function duration(minutes) {
    const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
    return [h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

module.exports = {label, wrapLabel, icon, setIcon, show, host, Hero, setLevel, Section, Row, button, Segmented, Meter,
    dressSlider, Empty, footer, duration};
