/** Cities with a warehouse, and the cities that parcels go to. The biggest come first. */
export interface Place {
  code: string;
  city: string;
  region: string;
  postalCode: string;
  timeZone: string;
  lat: number;
  lon: number;
  /** How much goes there, compared with the others. */
  size: number;
}

const EAST = 'America/New_York';
const CENTRAL = 'America/Chicago';
const MOUNTAIN = 'America/Denver';
const PACIFIC = 'America/Los_Angeles';

const ROWS: [string, string, string, string, string, number, number, number][] = [
  // The first two are the warehouses of the normal seed.
  ['CHI', 'Chicago', 'IL', '60607', CENTRAL, 41.88, -87.63, 5],
  ['DEN', 'Denver', 'CO', '80216', MOUNTAIN, 39.74, -104.99, 3],
  ['LAX', 'Los Angeles', 'CA', '90021', PACIFIC, 34.05, -118.24, 7],
  ['NYC', 'New York', 'NY', '10018', EAST, 40.71, -74.01, 8],
  ['DAL', 'Dallas', 'TX', '75207', CENTRAL, 32.78, -96.8, 4],
  ['HOU', 'Houston', 'TX', '77002', CENTRAL, 29.76, -95.37, 4],
  ['ATL', 'Atlanta', 'GA', '30318', EAST, 33.75, -84.39, 4],
  ['PHL', 'Philadelphia', 'PA', '19134', EAST, 39.95, -75.17, 3],
  ['PHX', 'Phoenix', 'AZ', '85009', 'America/Phoenix', 33.45, -112.07, 3],
  ['SEA', 'Seattle', 'WA', '98108', PACIFIC, 47.61, -122.33, 3],
  ['BOS', 'Boston', 'MA', '02118', EAST, 42.36, -71.06, 3],
  ['MIA', 'Miami', 'FL', '33142', EAST, 25.76, -80.19, 3],
  ['OAK', 'Oakland', 'CA', '94607', PACIFIC, 37.8, -122.27, 3],
  ['DTW', 'Detroit', 'MI', '48210', EAST, 42.33, -83.05, 2],
  ['MSP', 'Minneapolis', 'MN', '55413', CENTRAL, 44.98, -93.27, 2],
  ['SAN', 'San Diego', 'CA', '92113', PACIFIC, 32.72, -117.16, 2],
  ['TPA', 'Tampa', 'FL', '33605', EAST, 27.95, -82.46, 2],
  ['STL', 'St. Louis', 'MO', '63103', CENTRAL, 38.63, -90.2, 2],
  ['CLT', 'Charlotte', 'NC', '28206', EAST, 35.23, -80.84, 2],
  ['PDX', 'Portland', 'OR', '97210', PACIFIC, 45.52, -122.68, 2],
  ['SAT', 'San Antonio', 'TX', '78218', CENTRAL, 29.42, -98.49, 2],
  ['CMH', 'Columbus', 'OH', '43207', EAST, 39.96, -83.0, 2],
  ['BNA', 'Nashville', 'TN', '37210', CENTRAL, 36.16, -86.78, 2],
  ['IND', 'Indianapolis', 'IN', '46241', 'America/Indiana/Indianapolis', 39.77, -86.16, 2],
  ['BWI', 'Baltimore', 'MD', '21224', EAST, 39.29, -76.61, 2],
  ['LAS', 'Las Vegas', 'NV', '89118', PACIFIC, 36.17, -115.14, 2],
  ['MCI', 'Kansas City', 'MO', '64120', CENTRAL, 39.1, -94.58, 1.5],
  ['PIT', 'Pittsburgh', 'PA', '15201', EAST, 40.44, -79.99, 1.5],
  ['SMF', 'Sacramento', 'CA', '95828', PACIFIC, 38.58, -121.49, 1.5],
  ['MKE', 'Milwaukee', 'WI', '53204', CENTRAL, 43.04, -87.91, 1.5],
  ['SLC', 'Salt Lake City', 'UT', '84104', MOUNTAIN, 40.76, -111.89, 1.5],
  ['MEM', 'Memphis', 'TN', '38118', CENTRAL, 35.15, -90.05, 1.5],
  ['OKC', 'Oklahoma City', 'OK', '73108', CENTRAL, 35.47, -97.52, 1],
  ['SDF', 'Louisville', 'KY', '40209', 'America/Kentucky/Louisville', 38.25, -85.76, 1],
  ['ABQ', 'Albuquerque', 'NM', '87107', MOUNTAIN, 35.08, -106.65, 1],
  ['OMA', 'Omaha', 'NE', '68107', CENTRAL, 41.26, -95.93, 1],
  ['BUF', 'Buffalo', 'NY', '14206', EAST, 42.89, -78.88, 1],
  ['BOI', 'Boise', 'ID', '83705', 'America/Boise', 43.62, -116.2, 0.8],
  ['DSM', 'Des Moines', 'IA', '50317', CENTRAL, 41.59, -93.62, 0.8],
  ['SPO', 'Spokane', 'WA', '99202', PACIFIC, 47.66, -117.43, 0.6],
];

export const PLACES: Place[] = ROWS.map(
  ([code, city, region, postalCode, timeZone, lat, lon, size]) => ({
    code,
    city,
    region,
    postalCode,
    timeZone,
    lat,
    lon,
    size,
  }),
);
