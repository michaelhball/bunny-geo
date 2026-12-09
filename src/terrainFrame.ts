import terrain from "../data/terrain.json" with { type: "json" };

export type TerrainFrame = {
  width: number; // degrees of longitude
  depth: number; // degrees of latitude
  north: number; // latitude of the north edge
  length: number; // north-south length in mesh units; the mesh is 2 units wide
  heightScale: number; // mesh units per metre of height
};

// Frames the 3D terrain around a view centred on latitude lat and width degrees wide, with the
// numbers in data/terrain.json. The frame keeps at least minimumWidth degrees at the equator,
// widening by 1 / cos(latitude), and at most maximumWidth. Its depth is depthPerWidth of its east-west
// distance, and it stays inside the poles. Heights rise kmPerExaggeration times less than the
// frame's width in km, up to maximumExaggeration times their real height. Android's TerrainTable
// computes the same frame, and tests/fixtures/terrain-frames.json holds examples both check.
export function terrainFrame(lat: number, degrees: number): TerrainFrame {
  const f = terrain.frame;
  const cosine = Math.max(f.minimumCosine, Math.cos(lat * Math.PI / 180));
  const width = Math.min(f.maximumWidth, Math.max(f.minimumWidth / cosine, degrees));
  const depth = Math.min(f.maximumDepth, width * cosine * f.depthPerWidth);
  const north = Math.min(90, Math.max(-90 + depth, lat + depth / 2));
  const km = width * cosine * f.kmPerDegree;
  return {
    width, depth, north,
    length: 2 * depth / (width * cosine),
    heightScale: 2 / (1000 * km) * Math.min(f.maximumExaggeration, km / f.kmPerExaggeration),
  };
}
