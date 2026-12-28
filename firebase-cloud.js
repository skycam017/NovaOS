const firebaseConfig = {
  apiKey: 'AIzaSyAc3FkchEkHXWfDeBFdJzswXDTG3DWlV9E',
  authDomain: 'novaos-81a1e.firebaseapp.com',
  projectId: 'novaos-81a1e',
  storageBucket: 'novaos-81a1e.firebasestorage.app',
  messagingSenderId: '335047446247',
  appId: '1:335047446247:web:7c8afc3857e0cd9d7e5c42',
  measurementId: 'G-W8JQLGJ0LQ'
};

async function initializeCloudStore() {
  try {
    const [appSdk, authSdk, firestoreSdk] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js')
    ]);
    const firebaseApp = appSdk.initializeApp(firebaseConfig);
    const auth = authSdk.getAuth(firebaseApp);
    const db = firestoreSdk.getFirestore(firebaseApp);
    const googleProvider = new authSdk.GoogleAuthProvider();
    const appsCollection = firestoreSdk.collection(db, 'apps');

    window.novaCloud = {
      signIn: () => authSdk.signInWithPopup(auth, googleProvider),
      signOut: () => authSdk.signOut(auth),
      publishApp: async app => {
        if (!auth.currentUser) throw new Error('Sign in with Google before publishing.');
        const ref = await firestoreSdk.addDoc(appsCollection, {
          name: app.name,
          icon: app.icon,
          color: app.color,
          category: app.category,
          desc: app.desc,
          author: (auth.currentUser.displayName || auth.currentUser.email || 'NovaOS creator').slice(0, 100),
          ownerUid: auth.currentUser.uid,
          type: app.type,
          embedUrl: app.embedUrl,
          html: app.html,
          status: 'published',
          createdAt: firestoreSdk.serverTimestamp()
        });
        return ref.id;
      },
      removeApp: async appId => {
        if (!auth.currentUser) throw new Error('Sign in before removing an app.');
        await firestoreSdk.deleteDoc(firestoreSdk.doc(db, 'apps', appId));
      }
    };

    authSdk.onAuthStateChanged(auth, user => {
      window.dispatchEvent(new CustomEvent('nova-auth-change', {
        detail: user ? { uid: user.uid, displayName: user.displayName, email: user.email } : null
      }));
    });

    const publishedApps = firestoreSdk.query(
      appsCollection,
      firestoreSdk.where('status', '==', 'published')
    );
    firestoreSdk.onSnapshot(publishedApps, snapshot => {
      const items = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      items.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      window.dispatchEvent(new CustomEvent('nova-cloud-apps', { detail: items }));
    }, error => {
      console.error('NovaOS shared App Store could not load:', error);
      window.dispatchEvent(new CustomEvent('nova-cloud-error', { detail: error.message }));
    });
  } catch (error) {
    console.error('NovaOS Firebase SDK could not initialize:', error);
    window.dispatchEvent(new CustomEvent('nova-cloud-error', {
      detail: 'Firebase SDK unavailable. Check your connection and project configuration.'
    }));
  }
}

initializeCloudStore();
