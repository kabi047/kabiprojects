# How to publish AnyFile Studio

You don't need to install any developer tools.

- **Builds:** GitHub builds the Windows and Android apps for you on every push. Open the repository's **Actions** tab, choose the latest **Build apps** run and download the files under **Artifacts**:
  - `windows` contains the installer (`AnyFile-Studio-Setup-….exe`) and the Microsoft Store package (`.appx`).
  - `android` contains `AnyFile-Studio-debug.apk`, which you can install on a phone to try, and `AnyFile-Studio.aab`, which you upload to Google Play.
- **Releases:** to make a release, push a tag such as `v1.0.0`. The files are then also attached to a GitHub Release.

---

## 1. Try it first

| Platform | How |
|---|---|
| Android phone | Copy `AnyFile-Studio-debug.apk` to the phone, open it, and allow "install unknown apps" when asked. |
| Windows PC | Run `AnyFile-Studio-Setup-1.0.0-x64.exe`. Windows SmartScreen may warn because the file isn't signed yet: click **More info → Run anyway**. Builds installed from the Microsoft Store don't show this warning. |

---

## 2. Google Play Store (Android)

1. **Create a developer account** at <https://play.google.com/console>. It costs a one-time US$25 and needs ID verification.
   - New *personal* accounts must run a closed test with at least 12 testers for 14 days before going public.
   - *Organisation* accounts (which need a D-U-N-S number) skip this step.
2. **Create an upload key.** You do this once. Keep the file and passwords safe forever.
   - On any PC with Java installed, run:

     ```
     keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
     ```

   - No Java? Ask someone technical to run it for you, or use Android Studio: **Build › Generate Signed Bundle › Create new**.
3. **Give the key to GitHub** so builds are signed. In the repository go to **Settings › Secrets and variables › Actions › New repository secret** and add:
   - `ANDROID_KEYSTORE_BASE64`: the keystore file encoded as base64.
     - Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("upload.jks")) | Set-Clipboard`
     - macOS/Linux: `base64 -w0 upload.jks`
   - `ANDROID_KEYSTORE_PASSWORD`: the keystore password.
   - `ANDROID_KEY_ALIAS`: `upload`.
   - `ANDROID_KEY_PASSWORD`: the key password.
4. **Build a signed bundle.** Push a tag such as `v1.0.0`, or run the workflow again. Then download `AnyFile-Studio.aab`.
5. **Set up the app in Play Console.**
   1. Create the app: name "AnyFile Studio", app (not game), free or paid.
   2. Store listing: copy the text from `LISTING.md`.
      - Icon: `store/play-icon-512.png`.
      - Feature graphic: a 1024×500 image with the logo and the slogan "Every file tool. 100% offline."
      - Screenshots: from your phone.
   3. **App content:**
      - Privacy policy: host `PRIVACY.md` publicly and paste the link.
      - Data safety: "No data collected".
      - Ads: No.
      - Content rating: answer the questionnaire (every answer is No).
      - Target audience: 13+.
   4. **Release › Production** (or Closed testing first) › Create release › upload the `.aab` file.
      - Accept "Play App Signing". Google keeps the final signing key, and your upload key just proves the upload came from you.
6. **Every update:** raise `"version"` in `app/package.json` (for example `1.0.1`). The Android version number follows it automatically. Then push a new tag and upload the new `.aab` file.

---

## 3. Microsoft Store (Windows)

1. **Create a developer account** at <https://partner.microsoft.com/dashboard>. Individual accounts are currently free; company accounts cost a one-time fee.
2. In Partner Center choose **Apps and games › New product › MSIX or PWA app** and reserve the name "AnyFile Studio".
3. Open **Product management › Product identity**. Copy these three values into `app/electron-builder.yml` under `appx:`:
   - `Package/Identity/Name` → `identityName`
   - `Package/Identity/Publisher` (it starts with `CN=`) → `publisher`
   - `Package/Properties/PublisherDisplayName` → `publisherDisplayName`
4. Commit the change. GitHub then builds a new `.appx` that matches your account. Microsoft signs Store packages for you, so no certificate is needed.
5. Create a submission:
   - **Pricing.**
   - **Properties:** category Productivity; privacy policy URL.
   - **Age ratings.**
   - **Packages:** upload both `.appx` files (x64 and arm64).
   - **Store listing:** text from `LISTING.md` and screenshots.
6. Submit. Certification usually takes 1–3 days.

**Selling outside the Store** (the `.exe` file): buy a code-signing certificate, which costs roughly US$100–400 a year, so Windows trusts the installer and stops showing the SmartScreen warning. Then add the certificate to the build (electron-builder docs, "Code Signing").

---

## 4. Apple App Store (iPhone / iPad / Mac), when you're ready

The same app can become an iOS app with Capacitor. This needs:
- A Mac with Xcode.
- An Apple Developer account (US$99 a year).

On the Mac, run:

```
cd app && npm ci && npm run build && npx cap add ios && npx cap open ios
```

Then set your team in Xcode and choose **Product › Archive › Distribute**.

The app's code is already iOS-ready: saving uses the Documents folder and the share sheet.

---

## Selling: free, paid or freemium?

- **Paid up-front** is simplest: set a price in each store. There's no extra code, and the stores handle payment and tax.
- **Free with a "Pro" unlock** (in-app purchase) needs the Google Play Billing and Microsoft Store purchase APIs. Unlike the rest of the app, the purchase check does use the network.

Paid up-front fits the "fully offline, no account" promise best.

---

## Checklist before the first release

- [ ] Replace `<your support email>` in `PRIVACY.md` and host it publicly
- [ ] Partner Center identity values copied into `electron-builder.yml`
- [ ] Android signing secrets added to GitHub
- [ ] Screenshots and a 1024×500 feature graphic
- [ ] Tested the APK on a real phone and the installer on a real PC
- [ ] Tag `v1.0.0` pushed and the artifacts downloaded
