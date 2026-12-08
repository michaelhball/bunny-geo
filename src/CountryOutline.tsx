import { useState } from "react";
import type { outlineShape } from "../server/outline-shape.mjs";
import "./country-outline.css";

// The SVG view boxes and paths the server sends with an outline card.
type Outline = ReturnType<typeof outlineShape>;

export function CountryOutline({outline, correct}: {outline: Outline; correct?: boolean}) {
  const [showAll, setShowAll] = useState(false);
  const {viewBox, focusedViewBox, paths} = outline;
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
