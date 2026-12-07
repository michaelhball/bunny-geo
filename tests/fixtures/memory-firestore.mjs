export function memoryFirestore() {
  const docs = new Map();
  let revision = 0;
  return {
    get:async path => docs.get(path),
    // Every stored document path, for tests that look for leftovers.
    paths:() => [...docs.keys()],
    getMany:async paths => paths.map(path => docs.get(path)),
    async commit(writes) {
      for (const {path,condition} of writes) {
        if ((condition?.exists === false && docs.has(path)) ||
            (condition?.updateTime && docs.get(path)?.updateTime !== condition.updateTime))
          throw Object.assign(Error("Concurrent change"), {status:503, conflict:true});
      }
      const updateTime = String(++revision);
      return writes.map(({path,fields}) => {
        if (fields) docs.set(path, {fields,updateTime});
        else docs.delete(path);
        return {updateTime};
      });
    },
  };
}
