import Image from "next/image";

/** The Art Sport Badminton logo, for the sign-in pages. */
export function ArtSportLogo() {
  return <Image src="/art-sport-logo.png" alt="Art Sport Badminton" width={184} height={96} priority className="mb-2" />;
}
