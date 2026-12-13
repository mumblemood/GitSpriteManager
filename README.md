# GitSpriteManager

Webapp zum Verwalten der Pixelart-Sprites eines Spiels, die in einem GitHub-Repo liegen.

1. **Durchsuchen und beschreiben:** Ordner ansehen, jedem Bild eine Beschreibung und Tags geben.
2. **Exportieren:** Ausgewählte Sprites zu einem Sprite-Sheet (PNG) bündeln, dazu ein Manifest (`.json`).
3. **Extern bearbeiten:** Das Sheet in Aseprite, Photoshop usw. bearbeiten. Positionen nicht verschieben.
4. **Importieren:** Sheet und Manifest wieder laden. Die App schneidet jedes Sprite heraus, vergleicht es pixelgenau mit dem Repo und zeigt nur echte Änderungen.
5. **Committen:** Alle Änderungen landen als ein Commit im Repo, auf Wunsch auf einem neuen Branch.

Die App ist eine statische Seite ohne Server: `index.html`, `app.js`, `png.js`. Sie läuft über GitHub Pages oder direkt per Doppelklick auf `index.html`.

## Zugriff

Die App braucht ein Fine-grained Personal Access Token
([anlegen](https://github.com/settings/personal-access-tokens/new)):
Repository access nur für das Spiel-Repo, Permission **Contents: Read and write**.
Das Token bleibt im Browser und wird nur an `api.github.com` geschickt.

## Dateiformate

### Beschreibungen: `sprites.meta.json` (eine pro Ordner)

```json
{
  "format": "gitspritemanager-meta/1",
  "sprites": {
    "barde.png": { "beschreibung": "Wandernder Barde, Dorf Birkenfeld", "tags": ["figur", "npc"] }
  }
}
```

Schlüssel ist der Dateiname im selben Ordner. Bilder ohne Eintrag gelten als „ohne Beschreibung“.

### Sheet-Manifest (`sheet_….json`)

```json
{
  "format": "gitspritesheet/1",
  "bild": "sheet_items_20261212.png",
  "quelle": { "repo": "mumblemood/Crownfall", "branch": "main", "commit": "…" },
  "raster": { "anordnung": "grid", "abstand": 2, "zellbreite": 32, "zellhoehe": 32, "spalten": 8, "breite": 274, "hoehe": 106 },
  "sprites": [
    { "pfad": "packs/beispiel_pack/items/ring.png", "x": 2, "y": 2, "breite": 32, "hoehe": 32,
      "zelle": { "x": 2, "y": 2, "breite": 32, "hoehe": 32 },
      "blob": "<git-sha beim Export>", "beschreibung": "…", "tags": ["…"] }
  ]
}
```

- `x/y/breite/hoehe`: wo das Sprite im Sheet liegt. Beim Import wird genau dieser Ausschnitt gelesen.
- `zelle`: der Platz, der dem Sprite zusteht. Mit „Größenänderung erlauben“ darf Inhalt in die ganze Zelle wachsen.
- `blob`: Git-SHA beim Export. Hat sich die Datei im Repo seitdem geändert, warnt der Import.
- Beschreibungen und Tags im Manifest dürfen extern geändert werden; sie fließen beim Import mit ein.
- Ein neuer Eintrag mit unbekanntem `pfad` legt beim Commit eine neue Datei an.
- Das Manifest steckt zusätzlich als `iTXt`-Chunk (`gitspritesheet`) im PNG. Grafikprogramme verwerfen es oft beim Speichern, die `.json` ist die verlässliche Quelle.

## Feste Figurengrößen und Zielrahmen

Figuren haben eine feste sichtbare Höhe je Rasse und Alter (Tabelle unter „Größen“, Standard wie im Spiel: Mensch 50 px, Kind × 0,62, Greis × 0,94). Rasse und Alter stehen in `sprites.meta.json` (`rasse`, `alter`); fehlen sie, schlägt die App sie aus dem Dateinamen vor.

„Für KI-Bearbeitung vorbereiten“ im Export bringt jede Figur auf ihre Zielhöhe, legt einen Rahmen in Cyan um die Zielfläche und füllt den Hintergrund mit einer wählbaren Farbe. Der Import findet die Rahmen auch in skalierten JPGs wieder, entfernt Hintergrund (nur von außen, per Flutfüllung), Rahmen und Bodenschatten und rechnet jede Figur auf ihre Zielhöhe herunter. Ohne Rahmen erkennt der Import die Figuren frei.

## Import

Der Import öffnet im Vollbild (X oben rechts schließt, Scrollleiste rechts zum Greifen). Oben stehen nur die nötigen Einstellungen:

- **Lesart:** „Figuren erkennen“ für Bilder von der KI (mit oder ohne Zielrahmen), „Pixelgenau nach Manifest“ für ein unverändertes PNG. Wird automatisch gewählt.
- **Figurenhöhe:** nach Größentabelle (Rasse × Alter), wie das alte Sprite oder eine feste Höhe für alle. Pro Sprite lässt sich die Höhe beim gewählten Rahmen überschreiben.
- **Freistellen (0–100):** kleiner schont die Figur (weniger Schatten- und Randabzug, auch hintergrundähnliche Farben bleiben), größer schneidet kräftiger.
- **JPG-Randsäume (0–100):** Randpixel mit mehr als diesem Anteil Hintergrundfarbe werden transparent, die übrigen bekommen die reine Figurfarbe.

Das Bild zeigt den Ausschnitt mit den Figuren und je Figur einen Rahmen mit dem Namen des Sprites. Rahmen antippen, verschieben oder an den grünen Punkten ziehen; die Figur wird neu freigestellt. Beim gewählten Rahmen: Zuordnung ändern, Höhe setzen, „Einpassen“ (Rahmen auf die Umrisse der Figur, auch wenn sie abgeschnitten war) und „Rahmen löschen“. Sprites ohne Figur stehen unter „Ohne Figur“: Knopf antippen, dann eine freie Figur antippen oder einen neuen Rahmen ziehen.

## Python-Skript: KI-JPG zu sauberem PNG

`tools/jpg_zu_png.py` macht dasselbe wie der Import „Frei“, aber auf dem eigenen Rechner: Hintergrund und Schatten entfernen, Figuren finden und zuordnen, auf die Zielhöhe (Rasse × Alter) verkleinern, Palette und Alpha bereinigen. Heraus kommen ein PNG-Sheet mit neuem Manifest, das die App im Modus „Raster“ verlustfrei einliest, und die einzelnen Sprites.

```
pip install pillow numpy
python tools/jpg_zu_png.py gemini.jpg sheet.json --original sheet.png
python tools/jpg_zu_png.py gemini.jpg sheet.json --vorschau          # nur Bereiche anzeigen
python tools/jpg_zu_png.py gemini.jpg sheet.json --bereich haendlerin.png=410,120,90,160
```

JPG-Randsäume: Ein Randpixel wird als Mischung aus Figurfarbe und Hintergrundfarbe zerlegt. Liegt der Hintergrundanteil über dem Grenzwert, wird es transparent, sonst bekommt es die reine Figurfarbe. In der App stellst du den Grenzwert im Import per Schieberegler ein (Standard 35 %), im Skript mit `--saum 25` (oder `--saum aus`).

Ausgabe neben dem Bild: `<name>_bereiche.png` (Kontrolle), `<name>_sauber.png` + `<name>_sauber.json` (in die App laden), `einzeln/`. Optionen: `--farben original` (Palette des alten Sprites), `--umriss` (1-px-Umriss), `--ausgabe ORDNER`.

## Gemini-Gem

[docs/gemini-gem-prompt.md](docs/gemini-gem-prompt.md) enthält die Anweisungen für einen Gemini-Gem, der Sheets und Manifeste im Stil von Crownfall bearbeitet und beschreibt.

## Technik

- PNGs werden ohne Canvas gelesen und geschrieben, damit halbtransparente Pixel exakt erhalten bleiben (geprüft an allen Bildern von Crownfall).
- Vollständig transparente Pixel gelten beim Vergleich als gleich, egal welche Farbe sie tragen.
- Bilder werden nach Git-SHA im Browser (IndexedDB) zwischengespeichert.
- Commits laufen über die Git-Data-API: Blobs, Tree, Commit, Ref-Update. Scheitert ein Schritt, bleibt das Repo unverändert.
