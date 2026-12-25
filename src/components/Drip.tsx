const PATHS = {
  page: "M0 0H1280V128C1210 120 1190 190 1150 190S1110 140 1040 140C960 140 940 160 880 160S820 150 800 170S775 222 745 222S715 152 660 142C540 122 200 150 0 150Z",
  journal: "M0 0H1280V150C1200 140 1180 200 1140 200S1100 155 1000 158C800 165 700 148 520 155S400 215 365 215S340 160 240 158S60 170 0 160Z",
};

export default function Drip({ path = "page" }: { path?: keyof typeof PATHS }) {
  return (
    <svg className="app-drip" viewBox="0 116 1280 108" preserveAspectRatio="none" aria-hidden="true">
      <path d={PATHS[path]} />
    </svg>
  );
}
