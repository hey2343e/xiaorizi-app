/** 抬头：两朵花夹着「小日子」。 */
export function Brand() {
  return (
    <div className="hd-brand">
      <span className="hd-flower" aria-hidden="true" />
      <h1 className="hd-brand__name">
        小日子
        <svg
          viewBox="0 0 160 20"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M2 5C30 2 62 4 96 2.500C122 1.5 144 3 158 1.500C156.5 6 159.5 12 157 17.500C128 19 98 16.5 66 18.500C42 19.5 20 17.5 3 19C4.5 14 .5 10 2 5Z" />
        </svg>
      </h1>
      <span className="hd-flower hd-flower--pink" aria-hidden="true" />
    </div>
  )
}
