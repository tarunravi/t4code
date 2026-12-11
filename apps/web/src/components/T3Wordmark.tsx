import type { SVGProps } from "react";

// The T is the T3 Code mark's own T. The 4 is drawn in the same geometric
// weight as the 3 it replaces: a 13.2 unit stem, a 10.8 unit crossbar and a
// diagonal of the same thickness around an open counter.
const T4_MARK_PATH =
  "M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509Z" +
  "M92.4 37H105.6V70.6H111.6V81.4H105.6V93H92.4V81.4H65.4V71.6L92.4 37Z" +
  "M92.4 53.6L78.7 70.6H92.4V53.6Z";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="15.5309 37 96.0691 56" xmlns="http://www.w3.org/2000/svg">
      <path d={T4_MARK_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
