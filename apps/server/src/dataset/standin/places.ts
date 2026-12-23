/** Approximate centres of real neighbourhoods: name, latitude, longitude. */
export const CITIES: Record<string, [string, number, number][]> = {
  Bengaluru: [
    ["Indiranagar", 12.9784, 77.6408], ["Koramangala", 12.9352, 77.6245],
    ["HSR Layout", 12.9116, 77.6389], ["Jayanagar", 12.925, 77.5938],
    ["Whitefield", 12.9698, 77.75], ["Malleshwaram", 13.0031, 77.5643],
    ["JP Nagar", 12.9063, 77.5857], ["Marathahalli", 12.9592, 77.6974],
    ["Hebbal", 13.0358, 77.597], ["Basavanagudi", 12.9421, 77.5755],
  ],
  Mumbai: [
    ["Bandra West", 19.0596, 72.8335], ["Andheri West", 19.1364, 72.8296],
    ["Powai", 19.1176, 72.906], ["Dadar", 19.0178, 72.8478],
    ["Colaba", 18.9125, 72.8235], ["Lower Parel", 18.9953, 72.83],
    ["Juhu", 19.1075, 72.832], ["Chembur", 19.0522, 72.9005],
    ["Malad West", 19.1874, 72.8424], ["Ghatkopar East", 19.079, 72.908],
  ],
  Delhi: [
    ["Connaught Place", 28.6315, 77.2167], ["Hauz Khas", 28.5494, 77.2001],
    ["Karol Bagh", 28.6514, 77.1907], ["Lajpat Nagar", 28.5677, 77.2433],
    ["Saket", 28.5245, 77.2066], ["Rajouri Garden", 28.6415, 77.1209],
    ["Dwarka", 28.5921, 77.046], ["Rohini", 28.7383, 77.0822],
    ["Greater Kailash", 28.5482, 77.238], ["Mayur Vihar", 28.609, 77.294],
  ],
  Hyderabad: [
    ["Banjara Hills", 17.4156, 78.4347], ["Jubilee Hills", 17.4325, 78.407],
    ["Gachibowli", 17.4401, 78.3489], ["Madhapur", 17.4483, 78.3915],
    ["Kukatpally", 17.4948, 78.3996], ["Secunderabad", 17.4399, 78.4983],
    ["Himayatnagar", 17.401, 78.489], ["Kondapur", 17.4622, 78.3568],
    ["Ameerpet", 17.4375, 78.4483], ["Begumpet", 17.4447, 78.4664],
  ],
  Chennai: [
    ["T Nagar", 13.0418, 80.2341], ["Adyar", 13.0067, 80.257],
    ["Anna Nagar", 13.085, 80.2101], ["Velachery", 12.9815, 80.218],
    ["Mylapore", 13.0339, 80.2676], ["Nungambakkam", 13.0595, 80.2425],
    ["Besant Nagar", 13.0003, 80.2647], ["Porur", 13.0382, 80.1565],
    ["Tambaram", 12.9249, 80.1], ["Kilpauk", 13.0827, 80.242],
  ],
  Pune: [
    ["Koregaon Park", 18.5362, 73.894], ["Kothrud", 18.5074, 73.8077],
    ["Viman Nagar", 18.5679, 73.9143], ["Baner", 18.559, 73.7868],
    ["Aundh", 18.558, 73.8075], ["Hinjawadi", 18.5913, 73.7389],
    ["Hadapsar", 18.5089, 73.926], ["Shivajinagar", 18.5308, 73.8475],
    ["Wakad", 18.5987, 73.7688], ["Camp", 18.5122, 73.8794],
  ],
};

const COMMON: [string, string][] = [
  ["North Indian", "Mughlai"], ["South Indian", "Chinese"], ["Street Food", "North Indian"],
  ["Chinese", "North Indian"], ["Mughlai", "Chinese"], ["South Indian", "Street Food"],
];

/** Ten cuisine pairs per city, each used by two restaurants. */
export const CUISINE_PAIRS: Record<string, [string, string][]> = {
  Bengaluru: [...COMMON, ["South Indian", "North Indian"], ["Coastal", "South Indian"], ["Bengali", "Chinese"], ["Gujarati", "Street Food"]],
  Mumbai: [...COMMON, ["Maharashtrian", "Street Food"], ["Coastal", "Maharashtrian"], ["Gujarati", "Street Food"], ["Coastal", "Chinese"]],
  Delhi: [...COMMON, ["Mughlai", "North Indian"], ["Street Food", "Chinese"], ["Bengali", "Mughlai"], ["Gujarati", "North Indian"]],
  Hyderabad: [...COMMON, ["Mughlai", "South Indian"], ["Mughlai", "Street Food"], ["Coastal", "South Indian"], ["Gujarati", "South Indian"]],
  Chennai: [...COMMON, ["South Indian", "Coastal"], ["Coastal", "Chinese"], ["Bengali", "South Indian"], ["Gujarati", "South Indian"]],
  Pune: [...COMMON, ["Maharashtrian", "Street Food"], ["Maharashtrian", "North Indian"], ["Gujarati", "Maharashtrian"], ["Coastal", "Maharashtrian"]],
};

// Combined into invented restaurant names.
export const NAME_STARTS = [
  "Copper Kite", "Marigold Lane", "Monsoon Lantern", "Indigo Tamarind", "Brass Sparrow",
  "Paper Peacock", "Moonlit Banyan", "Teak Window", "Cobalt Clove", "Velvet Turmeric",
  "Amber Anklet", "Wandering Cumin", "Seventh Verandah", "Crooked Ladle", "Laughing Lotus",
  "Painted Pestle", "Quiet Courtyard", "Rickshaw Bell", "Silver Jackfruit", "Tin Trunk",
];
/** One ending per city, so no name repeats. */
export const NAME_ENDS: Record<string, string> = {
  Bengaluru: "Kitchen", Mumbai: "Canteen", Delhi: "Rasoi",
  Hyderabad: "Dastarkhwan", Chennai: "Eating House", Pune: "Bhojan",
};

/** What people expect to find: always on the menu of the main cuisine. */
export const STAPLES: Record<string, string[]> = {
  "North Indian": ["Butter Chicken", "Paneer Butter Masala", "Butter Naan", "Tandoori Roti", "Dal Makhani", "Chole Bhature"],
  Mughlai: ["Hyderabadi Chicken Dum Biryani", "Mutton Dum Biryani", "Veg Dum Biryani", "Egg Biryani", "Chicken Korma"],
  "South Indian": ["Masala Dosa", "Idli Sambar", "Medu Vada", "Curd Rice", "Plain Dosa"],
  Chinese: ["Veg Hakka Noodles", "Veg Fried Rice", "Chicken Fried Rice", "Chilli Chicken", "Chilli Paneer"],
  "Street Food": ["Pav Bhaji", "Vada Pav", "Pani Puri", "Chicken Kathi Roll", "Jain Pav Bhaji"],
  Coastal: ["Goan Fish Curry", "Goan Prawn Curry", "Fish Fry Tawa", "Steamed Red Rice"],
  Bengali: ["Bengali Fish Curry", "Kosha Mangsho", "Luchi", "Kolkata Chicken Biryani"],
  Gujarati: ["Khaman Dhokla", "Methi Thepla", "Gujarati Dal", "Phulka Roti"],
  Maharashtrian: ["Kanda Poha", "Sabudana Khichdi", "Kolhapuri Chicken"],
};

/** The usual drink with a cuisine. */
export const USUAL_DRINK: Record<string, string> = {
  "North Indian": "Sweet Lassi",
  "South Indian": "Filter Coffee",
  "Street Food": "Masala Chai",
};
