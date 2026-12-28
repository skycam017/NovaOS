# NovaOS
NovaOS — AI-powered web operating system

NovaOS is an installable Progressive Web App. On supported browsers, use the **Install** button in the top bar. On iPhone or iPad, open the site in Safari and choose **Share → Add to Home Screen**. The service worker caches the app shell and icon for offline startup.

The GitHub Pages deployment is available at <https://skycam017.github.io/NovaOS/>.

## Shared App Store setup

The App Store reads published apps from the Firebase project configured in `firebase-cloud.js`. Creators sign in with Google; anyone can browse, install, and run published apps. HTML apps run in a sandboxed iframe, and website embeds accept HTTPS links only.

Before cloud publishing works:

1. In Firebase Console, create the Firestore database and enable **Google** under Authentication → Sign-in method.
2. Add `skycam017.github.io` under Authentication → Settings → Authorized domains. This is required for Google sign-in on the published GitHub Pages site.
3. Publish the repository's Firestore rules with Firebase CLI: `firebase deploy --only firestore:rules`.

The Firebase web configuration is client-side configuration, not an admin credential. The Firestore rules restrict publishing to signed-in users, limit app fields and size, allow public reads of published apps, and let creators delete only their own apps. Never put a Firebase service-account key in this repository.
