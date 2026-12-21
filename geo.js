// Lokale metrische Projektion rund um den Hamburger Hauptbahnhof
export const O = { lat: 53.5530, lon: 10.0069 };
const KX = 111320 * Math.cos(O.lat * Math.PI / 180), KY = 110540;
export const toXY = (lon, lat) => [(lon - O.lon) * KX, (lat - O.lat) * KY];
export const toLL = (x, y) => [x / KX + O.lon, y / KY + O.lat];
