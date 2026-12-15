(() => {
  const databaseName = "selah_store_media_v1";
  const storeName = "media";
  const videoKey = "banner-video";

  function openDatabase() {
    if (!window.indexedDB) throw new Error("هذا المتصفح لا يدعم حفظ فيديو البانر.");
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("تعذر فتح مساحة حفظ فيديو البانر."));
    });
  }

  async function runTransaction(mode, operation) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      try {
        const transaction = database.transaction(storeName, mode);
        const request = operation(transaction.objectStore(storeName));
        let result;
        if (request) request.onsuccess = () => {
          result = request.result;
        };
        transaction.oncomplete = () => {
          database.close();
          resolve(result);
        };
        transaction.onerror = () => {
          database.close();
          reject(transaction.error || new Error("تعذر حفظ فيديو البانر."));
        };
        transaction.onabort = () => {
          database.close();
          reject(transaction.error || new Error("تعذر حفظ فيديو البانر."));
        };
      } catch (error) {
        database.close();
        reject(error);
      }
    });
  }

  window.bannerMediaStore = {
    saveVideo: video => runTransaction("readwrite", store => store.put(video, videoKey)),
    loadVideo: () => runTransaction("readonly", store => store.get(videoKey)),
    removeVideo: () => runTransaction("readwrite", store => store.delete(videoKey))
  };
})();
