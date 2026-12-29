# القرآن الكريم · Quran app

Listen to the Holy Quran from 240+ reciters on your **phone**, **Mac** and **LG TV**. One simple Arabic app, free, no ads, no account.

<p align="center">
  <img src="docs/phone-home.png" width="230" alt="Reciters">
  <img src="docs/phone-reciter.png" width="230" alt="Surahs of a reciter">
  <img src="docs/phone-player.png" width="230" alt="Player">
</p>

<div dir="rtl">

## بالعربية

تطبيق بسيط للاستماع إلى القرآن الكريم بأصوات أكثر من ٢٤٠ قارئاً، على الجوال والماك وتلفاز LG.

- **الجوال:** افتح الرابط https://quran-murattal.github.io/ واضغط «تثبيت التطبيق» في أعلى الصفحة. إن لم يدعم متصفحك التثبيت المباشر، فستظهر لك الخطوات. يستمر التشغيل والشاشة مطفأة، وعند صدور نسخة جديدة يظهر زر «تحديث».
- **الماك:** نزّل ملف `Quran-…-mac.zip` من صفحة [الإصدارات](https://github.com/quran-murattal/quran-app/releases/latest)، افتحه، واسحب التطبيق إلى مجلد التطبيقات. أول مرة: انقر عليه بالزر الأيمن ← فتح، أو من «إعدادات النظام ← الخصوصية والأمن» اختر «فتح على أي حال».
- **تلفاز LG:** نزّل ملف `.ipk` من صفحة الإصدارات وثبّته بوضع المطوّر (الخطوات بالإنجليزية في الأسفل).

</div>

## Features

- 240+ reciters and their recitations (riwayat), from the [mp3quran.net](https://www.mp3quran.net) library
  (one reciter, Salman Al-Mutairi, comes from the [Internet Archive](https://archive.org/details/salman-obaid-al-mutairi))
- Search reciters and surahs. Spelling is forgiving: أحمد / احمد, سورة / سوره, Arabic or Western digits
- Favorite reciters and favorite surahs
- Play order: ascending, descending, or repeat the same surah
- Picks up where you stopped, with a progress bar you can tap or drag
- Phone: keeps playing with the screen off, with controls on the lock screen
- Phone and Mac: download a reciter's surahs (all or some) to listen offline
- LG TV: made for the remote (arrows, OK, Back, number keys, play/pause keys) and the Magic Remote pointer

## Install

### Phone or any browser

1. Open **https://quran-murattal.github.io/**.
2. Tap **تثبيت التطبيق** (Install) at the top. Chrome, Edge and Samsung Internet install it right away; in other browsers
   (Safari, Firefox, inside Facebook or Instagram) the button shows the steps for that browser.

It opens like a normal app and works offline for downloaded surahs. Inside the installed app the install button is gone.
Opening the app online always gives you the newest version; if a new one comes out while it is open, an **تحديث** (Update)
button appears at the top. Updating never touches your downloads or favorites.
Tested on Android. iPhone (Safari → Share → Add to Home Screen) should work but has not been tested.

### Mac (macOS 13 or later, Apple-chip or Intel)

1. Download `Quran-<version>-mac.zip` from the [latest release](https://github.com/quran-murattal/quran-app/releases/latest).
2. Open the zip and drag **القرآن الكريم.app** to Applications.
3. The app isn't signed with an Apple developer certificate, so the first time macOS will refuse to open it. Either
   right-click the app → **Open**, or go to **System Settings → Privacy & Security** and click **Open Anyway**.

### LG TV (webOS)

Apps from outside the LG store need Developer Mode:

1. Install the **Developer Mode** app from the LG Content Store on the TV, sign in with an LG developer account and turn it on.
2. On a computer, install the webOS CLI: `npm install -g @webos-tools/cli`
3. Add the TV: `ares-setup-device` (use the IP address and passphrase shown in the Developer Mode app).
4. Download the `.ipk` from the [latest release](https://github.com/quran-murattal/quran-app/releases/latest) and run
   `ares-install -d <your-tv-name> Quran-<version>-lgtv.ipk`

<p align="center"><img src="docs/tv-reciter.png" width="720" alt="The app on a TV"></p>

## For developers

One page (`app/index.html`, `app/app.js`, `app/data.js`) runs everywhere:

| Folder | What it is |
|---|---|
| `app/` | The shared page, and the LG TV app (`appinfo.json`, icons). `build_data.py` refreshes the reciter list from the mp3quran.net API. |
| `mac/` | A small Swift window around the page (WebKit), with native downloads. `build.sh` builds and installs it. |
| `web/` | `build.sh` turns the page into the installable phone app (manifest, service worker) in `web/site/`, published to the `gh-pages` branch. |

```sh
node app/test_app.js           # tests
node web/test-pwa.cjs          # install, update and about screen in a real browser (needs Playwright, see the file)
node web/test-playback.cjs     # playback carries on through track ends, network cuts and missing files (same)
node web/test-ui.cjs           # every button with a real mouse and touch, progress bar inside the screen (same, slow)
python3 app/build_data.py      # refresh reciters from mp3quran.net (writes app/data.js)
mac/build.sh                   # build the Mac app and install it in /Applications
web/build.sh                   # build the phone app into web/site
ares-package app               # build the TV package
./release.sh                   # Mac zip + TV package for a GitHub release, in dist/
```

Needs macOS with the Xcode command line tools (Swift), Python 3 and Node. The TV package needs the webOS CLI.

## Credits

- Recitations and reciter data: [mp3quran.net](https://www.mp3quran.net) (API v3). The audio streams from their servers.
- Salman Al-Mutairi's recitation: the [Internet Archive](https://archive.org/details/salman-obaid-al-mutairi), streamed from its servers
  (listed in `OTHER` in `app/build_data.py`).
- Fonts: [Amiri](https://fonts.google.com/specimen/Amiri) and [Noto Kufi Arabic](https://fonts.google.com/noto/specimen/Noto+Kufi+Arabic), SIL Open Font License.

## License

The app's code is under the [MIT License](LICENSE). The recitations belong to their reciters and publishers.
