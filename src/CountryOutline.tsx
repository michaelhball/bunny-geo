import { useMemo, useState } from "react";
import { outlineShape, type OutlineGeometry } from "../server/outline-shape.mjs";

export function CountryOutline({geometry, correct}: {geometry: OutlineGeometry; correct?: boolean}) {
  const [showAll, setShowAll] = useState(false);
  const {viewBox, focusedViewBox, paths} = useMemo(() => outlineShape(geometry), [geometry]);
  return (
    <div className="country-outline" data-correct={correct}>
      <svg role="img" aria-label="Country outline" viewBox={showAll || !focusedViewBox ? viewBox : focusedViewBox}
        fill="currentColor" stroke="currentColor" fillRule="evenodd" strokeLinejoin="round">
        {paths.map((d, i) => <path key={i} d={d} vectorEffect="non-scaling-stroke" />)}
      </svg>
      {focusedViewBox && <button className="outline-framing" onClick={() => setShowAll(!showAll)}>
        {showAll ? "Zoom in" : "Show full extent"}
      </button>}
    </div>
  );
}
