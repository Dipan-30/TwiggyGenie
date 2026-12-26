export const CITY_CENTERS = {
  Bengaluru: { text: 'MG Road, Bengaluru City Centre', lat: 12.9716, lng: 77.5946 },
  Mumbai: { text: 'Bandra Kurla Complex, Mumbai Centre', lat: 19.076, lng: 72.8777 },
  Delhi: { text: 'Connaught Place, New Delhi Centre', lat: 28.6315, lng: 77.2167 },
  Hyderabad: { text: 'Banjara Hills, Hyderabad Centre', lat: 17.385, lng: 78.4867 },
  Chennai: { text: 'T. Nagar, Chennai Centre', lat: 13.0827, lng: 80.2707 },
  Pune: { text: 'Shivajinagar, Pune Centre', lat: 18.5204, lng: 73.8567 },
};

export const VALID_CITIES = Object.keys(CITY_CENTERS);
export const VALID_DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'];
export const VALID_ALLERGENS = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
];

export function getCityCenterAddress(city) {
  const center = CITY_CENTERS[city];
  if (!center) {
    return null;
  }
  return { text: center.text, lat: center.lat, lng: center.lng };
}
