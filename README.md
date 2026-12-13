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
- **Allgemeine Regler (0–100, für alle Figuren):** Freistellen (kleiner schont die Figur), JPG-Randsäume, Farbanzahl (2–64 Farben), Helligkeit, Kontrast, Sättigung, Umriss (selektiver Umriss: 0 aus, höher dunkler bis fast schwarz) sowie Einpassen (Toleranz, kleine Teile, Abstand). Grau = Standardwert; Bezeichnung antippen setzt den Standardwert zurück.
- **Regler pro Figur:** Im Bereich der gewählten Figur (unter dem Bild) gibt es dieselben Regler nur für diese Figur, dazu Live-Vorschau, Zuordnung und Höhe. Grau = übernimmt den allgemeinen Wert; Bezeichnung antippen = zurück zum allgemeinen Wert. Die Farbregler wirken auf die Palette, die Pixel bleiben scharf.

Das Bild zeigt den Ausschnitt mit den Figuren und je Figur einen Rahmen mit dem Namen des Sprites. Rahmen antippen, verschieben oder an den grünen Punkten ziehen; die Figur wird neu freigestellt. Am gewählten Rahmen hängen zwei Symbole: Einpassen (Rahmen auf die Umrisse der Figur; angeschnittene Nachbarn fliegen raus, eine abgeschnittene Figur wird vervollständigt) und Löschen. Nach dem Einpassen erscheint das Feld „Einpassen“ mit Live-Vorschau des fertigen Sprites und drei Reglern (0–100), die sofort neu einpassen: Toleranz (wie viel hintergrundähnliche Farbe wegfällt), Kleine Teile mitnehmen (abgesetzte Teile wie Schwertspitzen) und Abstand zum Rahmen. Die Werte bleiben gespeichert. Unter dem Bild: Zuordnung ändern und Höhe setzen. „Zuordnen zu …“ öffnet alle Sprites der Datenbank mit Suche, Ordnern, Gebiet und Rolle wie in der Hauptansicht; ein Sprite, das nicht im Sheet stand, wird dabei ergänzt. Im Vollbild steht ganz oben der Dateiname mit ✕, darunter die Vorschau des fertigen Sprites (unverzerrt), darunter das Bild, darunter „Ohne Figur“, im unteren Drittel die Regler zum Scrollen. Zoomen mit zwei Fingern, Strg + Mausrad oder den Knöpfen oben rechts im Bild; mit einem Finger auf freier Fläche verschieben. Das Vollbild-Symbol zeigt nur das Bild bildschirmfüllend. Sprites ohne Figur stehen unter „Ohne Figur“: Knopf antippen, dann eine freie Figur antippen oder einen neuen Rahmen ziehen.

Hintergrundreste innerhalb der Figur (eingeschlossene Flächen, Schatten in Hintergrundfarbe, JPG-Mischpixel im Hintergrund-Farbton) werden beim Import immer entfernt, auch bei Freistellen 0. Der Freistellen-Regler ist im schonenden Bereich (0–50) feiner abgestuft. Alle Regler stehen standardmäßig neutral: Farbanzahl „nicht reduziert“, Helligkeit/Kontrast/Sättigung neutral, Umriss aus.

## Filter, Optionen, Backup

- **Detailansicht:** öffnet im Vollbild; die Leiste mit „← Zurück“, Name und „Überarbeitet“ bleibt oben stehen, der Rest scrollt.

- **Überarbeitet:** Jede Karte hat oben rechts einen Haken (antippen schaltet um), dazu der grüne Schalter oben rechts in der Detailansicht. Beim Import und bei „Mit Reglern bearbeiten“ ist er für jedes übernommene Sprite vorausgewählt und lässt sich in der Liste unten je Sprite abwählen. Er wird als `"ueberarbeitet": true` in `sprites.meta.json` gespeichert und kommt mit ins Backup. Der Filter „Alle Stände / Offen / Überarbeitet“ zeigt nur offene oder fertige Sprites; die Ordnerliste zeigt „überarbeitet/alle ✓“.

- **Gebiet und Rolle:** Links unter der Suche. Gebiete kommen aus den Ordnern unter `gebiete/` und aus `data/prototyp.json` (Personen mit `gebiet` und `bild`/`portraet`); Rollen sind die Gruppen (`fraktion`: Stadt, Dorf, Feind, Diener, Kult, Wache) und Titel der Personen. Die Suche findet auch Namen und Titel der Personen.
- **Optionen (☰ oben rechts):** Verbindung, Figurengrößen, Backup als ZIP (aktueller Ordner, aktuelle Ansicht oder alles; mit sprites.meta.json je Ordner, ungespeicherte Änderungen inklusive; nach dem Laden auf „ZIP speichern“ tippen, weil Browser einen automatischen Download nach längerem Laden blockieren) und Backup (ZIP) einspielen (abweichende Bilder und Beschreibungen landen unter „Änderungen“).
- **Mit Reglern bearbeiten:** Im Detailfeld oder für die Auswahl. Öffnet vorhandene Sprites im selben Editor wie den Import; ohne Reglerbewegung bleibt jedes Sprite bitgenau gleich (Größe und Palette wie im Original). So lassen sich z. B. Konturen nachschneiden, Säume entfernen, Farben anpassen oder ein Umriss ergänzen.

## Gemini-Gem

[docs/gemini-gem-prompt.md](docs/gemini-gem-prompt.md) enthält die Anweisungen für einen Gemini-Gem, der Sheets und Manifeste im Stil von Crownfall bearbeitet und beschreibt.

## Technik

- PNGs werden ohne Canvas gelesen und geschrieben, damit halbtransparente Pixel exakt erhalten bleiben (geprüft an allen Bildern von Crownfall).
- Vollständig transparente Pixel gelten beim Vergleich als gleich, egal welche Farbe sie tragen.
- Bilder werden nach Git-SHA im Browser (IndexedDB) zwischengespeichert.
- Commits laufen über die Git-Data-API: Blobs, Tree, Commit, Ref-Update. Scheitert ein Schritt, bleibt das Repo unverändert.
