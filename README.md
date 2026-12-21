# HVV Netzbau

Ein Bahnspiel auf der echten Hamburg-Karte: Die U- und S-Bahn-Gleise kommen aus OpenStreetMap. Die Züge fahren mit Beschleunigung und Bremsweg und halten vor roten Blocksignalen. Eigene Strecken zeichnest du mit dem Finger.

## Online stellen (GitHub Pages)

1. Lege auf github.com ein neues Repository an, z. B. `hvv-netzbau`.
2. Entpacke die ZIP-Datei und lade **alle Dateien und den Ordner `js`** über „Add file → Upload files“ hoch. Wichtig: `index.html` muss direkt im Hauptverzeichnis liegen, nicht in einem Unterordner.
3. Öffne im Repository **Settings → Pages**. Wähle bei „Branch“ `main` und `/ (root)` und klicke auf **Save**.
4. Nach ein bis zwei Minuten läuft das Spiel unter `https://DEIN-NAME.github.io/hvv-netzbau/`.
5. Auf dem Handy kannst du es über „Zum Home-Bildschirm“ wie eine App ablegen.

Der erste Start dauert etwas länger, weil das Gleisnetz aus OpenStreetMap geladen wird. Danach liegt es im Speicher deines Browsers.

## Dateien

- `index.html` – Kartenansicht (Startseite)
- `netzplan.html` – schematischer Netzplan aus dem ersten Prototyp (noch nicht mit der Karte verknüpft)
- `js/sim.js` – Fahrwege, Blocksignale, Zugphysik
- `js/net.js` – Import aus OpenStreetMap, Ersatznetz, Speicher
- `js/main.js` – Karte, Bedienung, Gleisbau
- `js/geo.js` – Umrechnung zwischen Kartenkoordinaten und Metern

## Bedienung

- **Signale:** zeigt belegte Blockabschnitte in Rot und die Signale ab Zoomstufe 13.
- **Zug antippen:** zeigt Geschwindigkeit, nächsten Halt und ob der Zug vor einem roten Signal wartet. Züge mit rotem Rand stehen gerade vor einem roten Signal.
- **Linien:** Takt für Hauptverkehrszeit und Rest des Tages ändern, Linien stilllegen.
- **Bauen:** Strecke zeichnen, Stationen antippen, in Betrieb nehmen. Ist eine Kurve enger als der Mindestradius (U-Bahn 150 m, S-Bahn 300 m), lässt sich die Strecke nicht eröffnen.
- **Info → Netz neu laden:** holt aktuelle Gleisdaten aus OpenStreetMap.

Kartendaten © OpenStreetMap-Mitwirkende, Kartenstil: OpenFreeMap, Kartenbibliothek: MapLibre.
