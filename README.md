# Shots, a screenshot finder for iPhone

Pick your important screenshots, label and tag them, and find them again by searching. The app also reads the words inside each picture, so search finds those too. Your pictures stay on your phone. Only the app's own files go on GitHub.

## Put it online with GitHub Pages (free)
1. Unzip the file on a computer and sign in at github.com.
2. Click New repository. Name it `screenshot-finder`, set it to Public, and click Create repository. Don't put it inside your utang-tracker repository.
3. Click "uploading an existing file". Drag in everything from this folder, with the `art`, `icons` and `ocr` folders. Wait for all of it to finish (about 11 MB), then click Commit changes.
4. Go to Settings, then Pages. Under Source pick "Deploy from a branch", choose `main` and `/ (root)`, then click Save.
5. After a minute or two, the app is at https://YOUR-USERNAME.github.io/screenshot-finder/

Never upload screenshots or a backup file to this repository, because anyone can open it.

## Install it on your iPhone
1. Open that address in Safari.
2. Tap Share (it may be inside the ••• button), then Add to Home Screen. If you see "Open as Web App", leave it on. Tap Add.
3. Open it from the new icon, and only then add pictures. Pictures added in Safari stay in Safari.
4. Stay online and keep the app open the first time you add a picture, so it can get its word reader (about 7 MB). After that it works offline.

## Good to know
- An app like this can't look through your Photos by itself. You choose what to add, and it keeps a copy.
- Deleting the Home Screen icon deletes the pictures in the app. Your Photos are not touched.
- Tap Save backup now and then, and pick Save to Files. Restore adds back whatever is missing and leaves the rest alone. The backup isn't locked, so keep it private.
- It reads printed text best. Handwriting, fancy lettering and tiny text are often missed, so add a label for anything important. You can fix wrong words with Edit.

## Updating the app later
1. In the repository, click Add file, then Upload files. Drag in the changed files and folders and commit. Your pictures stay, because they're on your phone.
2. Wait a minute or two, then open the app while online. If it still looks old, close it fully and open it again.

For the sky look with the kitten (version 4), upload index.html, style.css, app.js, sw.js, manifest.webmanifest, and the `art` and `icons` folders.

The iPhone shows a new icon only after you add the app again, and removing the old icon deletes its pictures. So in this order: Save backup, check the file is in Files, remove the old icon, Add to Home Screen again, then Restore.

The word reader is Tesseract.js (Apache License 2.0, in `ocr/LICENSE.txt`).
