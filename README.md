# Golfama

Free golf GPS for iPhone: hole-up satellite maps, front/middle/back and plays-like distances,
hazards, live weather with storm alerts, distances read aloud, shot tracking with aim advice,
group games (stroke, Stableford, match play, skins), handicap index estimate, strokes-gained
estimate, range sessions, shareable course maps and scorecard images.

Free golf GPS, hole maps, plays-like distances, shot tracking, scoring and stats.
Runs in Safari and installs to your iPhone home screen. Your rounds stay on your phone.

## Put it online free (iPhone only, about 10 minutes)
1. Save the zip to the Files app and tap it once to unzip. You get a `golfama` folder.
2. In Safari go to github.com and sign up (free).
3. Tap **+** then **New repository**. Name it `golfama`, keep it **Public**, tap **Create repository**.
4. Tap **uploading an existing file** (or **Add file › Upload files**), then **choose your files**.
   Open the `golfama` folder, tap **Select**, select every file, tap **Open**, then **Commit changes**.
5. Open the repo's **Settings › Pages**. Under Branch choose **main** and **/(root)**, tap **Save**.
6. After a minute or two your app is at `https://YOUR-USERNAME.github.io/golfama/`.
7. Open that link in Safari, tap **Share › Add to Home Screen**. Open Golfama from the home screen
   and allow location **While Using the App**.

## Updating later
Upload all the new files over the old ones, in one go. GitHub can take up to 10 minutes to
serve the new version; Golfama notices and reloads itself once it has the new files.
If it still looks old, swipe the app closed and open it again.

## Free services it uses
- Course layouts: OpenStreetMap (Overpass API), © OpenStreetMap contributors
- Satellite photos: Esri World Imagery
- Weather and terrain height: Open-Meteo
- Map rotation: leaflet-rotate
