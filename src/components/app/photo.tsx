/** Willem van de Poll photographed Scottish ferries in 1934. All 3 are CC0; see the README. */
const photos = {
  crossing: { widths: [800, 1600, 2400], w: 1600, h: 720, alt: 'A small wooden ferry crosses a sea loch with 2 cars on its deck and 3 people at the stern. Dark hills rise behind it.' },
  loading: { widths: [600, 1200, 1800], w: 1200, h: 890, alt: 'An open touring car, loaded with luggage, drives off a stone slip onto the railed deck of a wooden ferry.' },
  harbor: { widths: [600, 1200, 1800], w: 1200, h: 761, alt: 'About 25 sailboats and rowboats lie at anchor in a calm bay between 2 headlands.' }
};
export function Photo({ name, className, sizes }: { name: keyof typeof photos; className?: string; sizes: string }) {
  const p = photos[name];
  return <img src={`/photos/${name}-${p.widths[1]}.webp`} srcSet={p.widths.map((w) => `/photos/${name}-${w}.webp ${w}w`).join(', ')} sizes={sizes} width={p.w} height={p.h} alt={p.alt} loading='lazy' decoding='async' className={className} />;
}
