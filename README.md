# Window Grid

A panel applet for the Cinnamon desktop that puts windows side by side.

![Three windows placed from one layout](docs/place.webp)

| Tab | What it does |
| --- | --- |
| **One window** | Click a place in a layout picture. The place lights up on the real screen before you click. The next window is then ready for the next place. Or drag over the squares to draw any size. |
| **All windows** | Arrange every window on a screen at once: even grid, one big with the others beside it, side by side, one above the other. The pictures show where each program would go. |
| **Saved** | Keep how the windows stand now and put them back later with one click. Programs that are not open are named. |

- Every step can be undone, including windows that were maximized or minimized.
- Several screens: choose the screen at the top. Layouts turn by themselves on a tall screen.
- Windows that cannot get small enough are named, choices that would be too small are switched off.
- Works with any theme.

| Keys | |
| --- | --- |
| `Super`+`G` | Open the menu. Arrows and `Enter` choose a place; on the squares, `Shift`+arrows make it larger |
| `Super`+`Shift`+`G` | Even grid of all windows on this screen |

Shortcuts for "one big window" and "undo", the space between windows and the number of squares are in the settings.

![Drawing a size on the squares](docs/draw.webp)

## Install

```bash
git clone https://github.com/hemangjoshi37a/window-grid-applet.git
cp -r window-grid-applet/files/window-grid@hjlabs.in ~/.local/share/cinnamon/applets/
```

Then right-click the panel, choose *Applets* and add *Window Grid*. Made for Cinnamon 6; tested on 6.6.9 with X11.

## Where it comes from

This is a fork of [gTile](https://github.com/shuairan/gTile) by vibou and shuairan, later maintained by the Cinnamon community.
The grid you draw on and the automatic arranging are their idea. The code was written anew as an applet with a menu.
Licence: GPL-3.0, see `LICENSE`.

`arranger.js` moves the windows, `applet.js` is the menu, `nk.js` holds its building blocks. `stylesheet.css` is generated
from the shared kit of [Neon-Grid](https://github.com/hemangjoshi37a/neon-grid) plus `own.css`.
