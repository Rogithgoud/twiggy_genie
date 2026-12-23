/**
 * Common Indian restaurant dishes, written for this project.
 *
 * Each line: name | usual price in rupees | usual prep minutes | ingredients
 * "OG" is short for onion, ginger, garlic. Vegetarian status, Jain status,
 * allergens and spice are never typed here: they come from the ingredients.
 */
const LISTS: Record<string, string> = {
  "North Indian": `
Paneer Butter Masala|270|22|paneer,butter,cream,cashew,tomato,OG,red chilli
Palak Paneer|250|20|paneer,spinach,cream,OG,green chilli
Kadai Paneer|265|22|paneer,capsicum,tomato,OG,red chilli,black pepper
Shahi Paneer|275|22|paneer,cream,cashew,khoya,OG,cardamom
Paneer Tikka|280|25|paneer,curd,capsicum,OG,mustard oil,red chilli
Paneer Bhurji|240|15|paneer,butter,tomato,OG,green chilli
Matar Paneer|235|20|paneer,peas,tomato,cream,OG,red chilli
Jain Paneer Tikka Masala|285|25|paneer,curd,cream,cashew,tomato,capsicum,red chilli
Jain Palak Paneer|255|20|paneer,spinach,cream,cumin,green chilli
Malai Kofta|270|28|paneer,potato,cream,cashew,maida,OG
Dal Makhani|230|20|urad dal,rajma,butter,cream,OG,red chilli
Dal Tadka|190|18|toor dal,ghee,cumin,hing,OG,red chilli
Jain Dal Fry|185|18|toor dal,ghee,tomato,cumin,hing,green chilli
Chole Masala|195|20|chickpeas,tomato,OG,red chilli,garam masala
Rajma Masala|195|20|rajma,tomato,OG,red chilli
Aloo Gobi|180|18|potato,cauliflower,OG,turmeric,green chilli
Jeera Aloo|165|15|potato,cumin,ginger,green chilli
Bhindi Masala|190|18|okra,tomato,onion,garlic,red chilli
Baingan Bharta|195|22|brinjal,tomato,OG,mustard oil,green chilli
Mushroom Masala|230|20|mushroom,tomato,cream,cashew,OG,red chilli
Mix Veg Curry|200|20|cauliflower,peas,carrot,beans,tomato,cream,OG
Lauki Kofta Curry|205|25|bottle gourd,gram flour,tomato,cashew,OG,red chilli
Butter Chicken|340|25|chicken,butter,cream,cashew,curd,tomato,OG,red chilli
Chicken Tikka Masala|335|25|chicken,curd,cream,cashew,tomato,OG,red chilli
Kadai Chicken|320|25|chicken,capsicum,tomato,OG,red chilli,black pepper
Chicken Tikka|310|25|chicken,curd,mustard oil,OG,red chilli
Tandoori Chicken Half|330|30|chicken,curd,mustard oil,OG,red chilli
Methi Chicken|315|25|chicken,fenugreek,curd,cream,OG,green chilli
Egg Curry|210|18|egg,tomato,OG,red chilli
Anda Bhurji|160|12|egg,butter,tomato,OG,green chilli
Tandoori Roti|30|8|wheat flour
Butter Naan|55|10|maida,curd,butter
Garlic Naan|70|10|maida,curd,butter,garlic
Aloo Paratha|110|15|wheat flour,potato,butter,ginger,green chilli
Paneer Paratha|140|15|wheat flour,paneer,butter,green chilli
Jeera Rice|150|12|rice,ghee,cumin
Boondi Raita|90|5|curd,gram flour,cumin
Chole Bhature|180|18|chickpeas,maida,curd,OG,red chilli
Rajma Chawal|185|15|rajma,rice,tomato,OG,red chilli`,

  "Mughlai": `
Hyderabadi Chicken Dum Biryani|310|30|chicken,rice,curd,ghee,fried onion,ginger,garlic,mint,red chilli,green chilli
Mutton Dum Biryani|410|35|mutton,rice,curd,ghee,fried onion,ginger,garlic,saffron,red chilli
Lucknowi Chicken Biryani|320|30|chicken,rice,curd,ghee,milk,fried onion,ginger,garlic,saffron
Chicken Tikka Biryani|330|30|chicken,rice,curd,ghee,OG,mustard oil,red chilli
Egg Biryani|230|25|egg,rice,curd,ghee,fried onion,ginger,garlic,red chilli
Veg Dum Biryani|230|28|rice,carrot,beans,peas,curd,ghee,fried onion,ginger,garlic,red chilli
Paneer Biryani|260|28|paneer,rice,curd,ghee,fried onion,ginger,garlic,red chilli
Jain Veg Biryani|240|28|rice,peas,beans,capsicum,curd,ghee,cashew,saffron,green chilli
Mushroom Biryani|250|28|mushroom,rice,curd,ghee,OG,red chilli
Kathal Biryani|255|30|jackfruit,rice,curd,ghee,OG,red chilli
Mutton Rogan Josh|420|35|mutton,curd,OG,fennel,mustard oil,red chilli
Mutton Korma|415|35|mutton,curd,cashew,ghee,OG,cardamom
Chicken Korma|335|28|chicken,curd,cashew,almond,cream,OG
Chicken Changezi|345|28|chicken,milk,cream,cashew,tomato,OG,red chilli
Nihari|430|40|mutton,wheat flour,ghee,OG,fennel,red chilli
Haleem|320|35|mutton,semolina,wheat flour,masoor dal,ghee,cashew,OG,green chilli
Mutton Seekh Kebab|340|25|mutton,OG,coriander,green chilli
Chicken Seekh Kebab|290|22|chicken,OG,coriander,green chilli
Chicken Malai Kebab|320|25|chicken,cream,cheese,cashew,curd,ginger,garlic
Reshmi Kebab|315|25|chicken,egg,cream,almond,ginger,garlic
Galouti Kebab|360|28|mutton,gram flour,ghee,cashew,OG
Hara Bhara Kebab|210|18|spinach,peas,potato,gram flour,ginger,green chilli
Dahi Ke Kebab|230|18|curd,paneer,bread,onion,green chilli
Paneer Pasanda|290|25|paneer,cream,cashew,almond,OG
Navratan Korma|270|25|paneer,cream,cashew,raisins,pineapple,peas,carrot,OG
Jain Paneer Korma|280|24|paneer,cream,cashew,tomato,cardamom,black pepper
Mirchi Ka Salan|170|18|many chillies,peanut,sesame,coconut,tamarind,OG
Rumali Roti|45|8|maida,wheat flour,milk
Sheermal|70|12|maida,milk,ghee,saffron
Mint Raita|80|5|curd,mint,cumin`,

  "South Indian": `
Plain Dosa|90|10|rice,urad dal,oil
Masala Dosa|120|12|rice,urad dal,potato,onion,mustard seeds,green chilli,butter
Mysore Masala Dosa|140|12|rice,urad dal,potato,onion,garlic,mustard seeds,red chilli,green chilli,butter
Ghee Roast Dosa|130|12|rice,urad dal,ghee
Paneer Dosa|160|13|rice,urad dal,paneer,onion,butter,green chilli
Rava Dosa|125|14|semolina,rice flour,buttermilk,cumin,green chilli,black pepper
Onion Uttapam|125|14|rice,urad dal,onion,green chilli
Jain Tomato Uttapam|125|14|rice,urad dal,tomato,coriander,green chilli
Set Dosa|110|12|rice,urad dal,poha
Pesarattu|120|13|moong dal,ginger,cumin,green chilli
Podi Dosa|135|12|rice,urad dal,sesame,ghee,hing,red chilli
Egg Dosa|130|12|rice,urad dal,egg,onion,black pepper
Idli Sambar|80|8|rice,urad dal,toor dal,onion,mustard seeds,hing,red chilli
Steamed Idli|60|8|rice,urad dal
Podi Idli|100|10|rice,urad dal,sesame,ghee,hing,red chilli
Medu Vada|90|10|urad dal,ginger,curry leaves,black pepper
Thayir Vadai|105|8|urad dal,curd,mustard seeds,hing,ginger,green chilli
Rava Upma|85|10|semolina,onion,mustard seeds,cashew,ginger,green chilli
Ven Pongal|105|12|rice,moong dal,ghee,cashew,ginger,black pepper
Lemon Rice|120|12|rice,lemon,peanut,mustard seeds,hing,green chilli
Curd Rice|110|8|rice,curd,mustard seeds,ginger,hing,green chilli
Jain Curd Rice|110|8|rice,curd,mustard seeds,curry leaves
Tamarind Rice|120|12|rice,tamarind,peanut,sesame,mustard seeds,hing,red chilli
Bisi Bele Bath|140|15|rice,toor dal,carrot,beans,peanut,ghee,mustard seeds,hing,onion,red chilli
Coconut Rice|125|12|rice,coconut,cashew,mustard seeds,green chilli
Tomato Rasam|75|8|tomato,tamarind,garlic,mustard seeds,hing,black pepper
Appam with Veg Stew|170|18|rice,coconut milk,carrot,potato,beans,onion,ginger,green chilli
Malabar Parotta|50|10|maida,oil
Kothu Parotta Veg|165|15|maida,carrot,cabbage,OG,green chilli
Kothu Parotta Egg|180|15|maida,egg,OG,green chilli
Chicken 65|250|18|chicken,curd,cornflour,egg,ginger,garlic,curry leaves,many chillies
Chicken Chettinad|310|28|chicken,coconut,OG,fennel,poppy seeds,red chilli,black pepper,green chilli
Andhra Chicken Fry|290|22|chicken,OG,curry leaves,many chillies
Gongura Mutton|390|35|mutton,mustard greens,OG,many chillies
Pepper Chicken Dry|295|22|chicken,OG,curry leaves,black pepper,green chilli
Avial|165|18|raw banana,yam,carrot,beans,coconut,curd,green chilli`,

  "Chinese": `
Veg Hakka Noodles|180|15|noodles,cabbage,carrot,capsicum,garlic,soy sauce,black pepper
Chicken Hakka Noodles|220|16|noodles,chicken,cabbage,carrot,garlic,soy sauce,black pepper
Egg Hakka Noodles|200|15|noodles,egg,cabbage,carrot,garlic,soy sauce,black pepper
Schezwan Noodles|195|15|noodles,cabbage,capsicum,garlic,schezwan sauce
Chilli Garlic Noodles|190|15|noodles,garlic,spring onion,soy sauce,red chilli,green chilli
Jain Hakka Noodles|190|15|noodles,cabbage,capsicum,beans,soy sauce,black pepper
Veg Fried Rice|175|14|rice,carrot,beans,peas,spring onion,soy sauce
Chicken Fried Rice|215|15|rice,chicken,egg,spring onion,soy sauce,black pepper
Egg Fried Rice|195|14|rice,egg,spring onion,soy sauce,black pepper
Schezwan Fried Rice|190|14|rice,carrot,beans,garlic,schezwan sauce
Jain Fried Rice|185|14|rice,beans,capsicum,cabbage,soy sauce,black pepper
Prawn Fried Rice|280|16|rice,prawn,egg,spring onion,soy sauce
Burnt Garlic Rice|185|14|rice,garlic,spring onion,soy sauce
Gobi Manchurian|190|16|cauliflower,maida,cornflour,OG,soy sauce,chilli sauce
Veg Manchurian Gravy|195|18|cabbage,carrot,maida,cornflour,OG,soy sauce,green chilli
Chilli Paneer|250|16|paneer,cornflour,maida,capsicum,OG,soy sauce,green chilli,chilli sauce
Jain Chilli Paneer|255|16|paneer,cornflour,capsicum,tomato,soy sauce,green chilli,red chilli
Chilli Mushroom|225|16|mushroom,cornflour,capsicum,OG,soy sauce,green chilli,chilli sauce
Honey Chilli Potato|200|16|potato,cornflour,honey,sesame,garlic,soy sauce,chilli sauce
Crispy Corn|180|14|corn,cornflour,garlic,spring onion,black pepper
Tofu in Black Pepper Sauce|240|16|tofu,capsicum,garlic,soy sauce,black pepper
Chilli Chicken|270|18|chicken,egg,cornflour,capsicum,OG,soy sauce,green chilli,chilli sauce
Chicken Manchurian|265|18|chicken,egg,cornflour,OG,soy sauce,green chilli
Dragon Chicken|285|18|chicken,egg,cornflour,cashew,OG,soy sauce,many chillies
Chicken Lollipop|275|20|chicken,egg,maida,ginger,garlic,soy sauce,red chilli
Garlic Prawns|360|18|prawn,garlic,butter,soy sauce,spring onion
Chilli Fish|320|18|fish,egg,cornflour,capsicum,OG,soy sauce,green chilli,chilli sauce
Veg Spring Roll|160|14|maida,cabbage,carrot,noodles,garlic,soy sauce
Chicken Spring Roll|190|15|maida,chicken,cabbage,garlic,soy sauce
Veg Steamed Momos|130|14|maida,cabbage,carrot,OG,black pepper,soy sauce
Chicken Steamed Momos|160|15|maida,chicken,OG,black pepper,soy sauce
Paneer Fried Momos|165|16|maida,paneer,onion,garlic,green chilli,soy sauce
Hot and Sour Soup|130|10|cabbage,carrot,mushroom,tofu,soy sauce,vinegar,red chilli,black pepper
Sweet Corn Soup|120|10|corn,carrot,beans,cornflour,black pepper
Chicken Manchow Soup|150|12|chicken,noodles,ginger,garlic,soy sauce,green chilli,black pepper`,

  "Street Food": `
Vada Pav|45|6|pav,potato,gram flour,peanut,garlic,ginger,mustard seeds,green chilli
Pav Bhaji|150|12|pav,potato,tomato,peas,capsicum,butter,OG,red chilli
Jain Pav Bhaji|160|12|pav,tomato,peas,capsicum,raw banana,butter,red chilli
Cheese Pav Bhaji|185|12|pav,potato,tomato,peas,cheese,butter,OG,red chilli
Misal Pav|130|12|sprouts,pav,gram flour,onion,garlic,coconut,mustard seeds,many chillies
Dabeli|60|6|pav,potato,peanut,butter,papdi chutney,onion,red chilli
Pani Puri|70|5|semolina,wheat flour,potato,chickpeas,mint,tamarind,green chilli
Sev Puri|85|6|maida,gram flour,potato,onion,papdi chutney,garlic,green chilli
Dahi Puri|95|6|semolina,wheat flour,curd,potato,gram flour,papdi chutney
Bhel Puri|80|6|poha,gram flour,peanut,potato,onion,tamarind,green chilli
Jain Bhel Puri|85|6|poha,gram flour,peanut,tomato,raw banana,tamarind,green chilli
Papdi Chaat|95|6|maida,curd,potato,chickpeas,papdi chutney
Dahi Bhalla|100|6|urad dal,curd,ginger,papdi chutney,red chilli
Aloo Tikki Chaat|100|10|potato,curd,chickpeas,papdi chutney,ginger,green chilli
Punjabi Samosa|40|6|maida,potato,peas,ginger,green chilli
Samosa Chaat|95|8|maida,potato,chickpeas,curd,onion,papdi chutney,green chilli
Onion Pakoda|90|10|gram flour,onion,green chilli
Paneer Pakoda|150|12|gram flour,paneer,red chilli
Mirchi Bajji|80|10|gram flour,hing,many chillies
Bread Pakoda|75|10|bread,gram flour,potato,ginger,green chilli
Veg Grilled Sandwich|130|10|bread,butter,potato,cucumber,tomato,onion,mint,green chilli
Paneer Kathi Roll|170|12|maida,paneer,capsicum,curd,OG,red chilli
Chicken Kathi Roll|190|14|maida,chicken,curd,OG,red chilli
Egg Roll|110|10|maida,egg,onion,ketchup,green chilli
Double Egg Chicken Roll|210|14|maida,egg,chicken,onion,ketchup,green chilli
Masala Omelette|90|8|egg,butter,onion,green chilli
Omelette Pav|100|8|egg,pav,butter,onion,green chilli
Bun Maska|60|4|pav,butter,milk
Masala Corn Cup|80|5|corn,butter,lemon,red chilli
Keema Pav|240|18|mutton,pav,butter,OG,green chilli`,

  "Coastal": `
Goan Fish Curry|330|25|fish,coconut,kokum,OG,red chilli
Goan Prawn Curry|370|24|prawn,coconut,kokum,OG,red chilli
Malabar Fish Curry|325|25|fish,coconut milk,tamarind,OG,curry leaves,red chilli,green chilli
Kerala Fish Moilee|340|24|fish,coconut milk,OG,mustard seeds,curry leaves,green chilli
Fish Fry Tawa|310|18|fish,rice flour,ginger,garlic,red chilli
Rava Fish Fry|320|18|fish,semolina,ginger,garlic,red chilli
Prawn Koliwada|360|18|prawn,gram flour,rice flour,ginger,garlic,red chilli
Prawn Ghee Roast|390|22|prawn,ghee,curd,garlic,tamarind,many chillies
Chicken Ghee Roast|330|25|chicken,ghee,curd,garlic,tamarind,many chillies
Crab Masala|450|35|crab,coconut,OG,red chilli,black pepper
Squid Butter Garlic|350|18|squid,butter,garlic,black pepper
Prawn Pulao|330|25|prawn,rice,ghee,coconut milk,OG,green chilli
Chicken Xacuti|335|28|chicken,coconut,poppy seeds,peanut,OG,red chilli,black pepper
Chicken Cafreal|320|25|chicken,OG,coriander,vinegar,green chilli,black pepper
Kori Gassi|325|28|chicken,coconut milk,OG,tamarind,red chilli
Neer Dosa|90|10|rice,coconut
Sol Kadhi|70|4|kokum,coconut milk,garlic,green chilli
Veg Stew Kerala Style|190|20|carrot,beans,potato,coconut milk,OG,green chilli
Kadala Curry|170|20|chickpeas,coconut,OG,mustard seeds,red chilli
Mushroom Xacuti|240|22|mushroom,coconut,poppy seeds,OG,red chilli
Tofu Coconut Curry|240|18|tofu,coconut milk,OG,curry leaves,green chilli
Pumpkin Erissery|170|20|pumpkin,coconut,mustard seeds,curry leaves,red chilli
Cabbage Thoran|140|14|cabbage,coconut,mustard seeds,curry leaves,green chilli
Egg Roast Kerala Style|190|18|egg,tomato,OG,curry leaves,red chilli,black pepper
Steamed Red Rice|80|8|rice,water`,

  "Bengali": `
Kosha Mangsho|410|38|mutton,curd,mustard oil,OG,red chilli,black pepper
Bengali Fish Curry|310|24|fish,potato,mustard oil,ginger,cumin,green chilli
Shorshe Fish|330|22|fish,mustard paste,mustard oil,poppy seeds,green chilli
Doi Fish|325|24|fish,curd,mustard oil,raisins,OG,green chilli
Fish Fry Kolkata Style|220|16|fish,egg,bread,OG,green chilli
Chingri Malai Curry|390|26|prawn,coconut milk,ghee,mustard oil,OG
Kolkata Chicken Biryani|300|30|chicken,rice,potato,egg,ghee,curd,milk,OG,saffron
Kolkata Mutton Biryani|390|35|mutton,rice,potato,egg,ghee,curd,milk,OG,saffron
Chicken Kosha|310|28|chicken,curd,mustard oil,OG,red chilli
Chicken Rezala|320|28|chicken,curd,cashew,poppy seeds,ghee,OG
Dimer Dalna|190|20|egg,potato,mustard oil,OG,red chilli
Mughlai Paratha Egg|160|15|maida,egg,onion,green chilli
Luchi|60|10|maida,ghee
Aloo Posto|180|18|potato,poppy seeds,mustard oil,green chilli
Jain Cholar Dal|165|18|chana dal,coconut,ghee,cumin,hing,sugar
Begun Bhaja|130|12|brinjal,mustard oil,turmeric,red chilli
Shukto|180|22|raw banana,brinjal,potato,milk,mustard paste,ginger
Mochar Chop|120|14|raw banana,potato,peanut,bread,ginger,green chilli
Chanar Dalna|230|22|chhena,potato,mustard oil,ginger,tomato,cumin
Dhokar Dalna|200|24|chana dal,potato,mustard oil,ginger,hing,red chilli
Basanti Pulao|190|18|rice,ghee,cashew,raisins,saffron,sugar
Koraishutir Kochuri|110|14|maida,peas,ghee,ginger,hing`,

  "Gujarati": `
Khaman Dhokla|100|10|gram flour,curd,mustard seeds,sesame,coriander,sugar,green chilli
Khandvi|120|12|gram flour,curd,mustard seeds,sesame,coconut
Methi Thepla|95|10|wheat flour,fenugreek,curd,sesame,red chilli
Fafda|90|10|gram flour,oil,black pepper
Handvo|130|18|rice,chana dal,curd,bottle gourd,sesame,mustard seeds,green chilli
Undhiyu|220|28|yam,brinjal,peas,raw banana,coconut,peanut,sesame,ginger,green chilli
Gujarati Kadhi|120|14|curd,gram flour,ghee,mustard seeds,hing,ginger,sugar
Gujarati Dal|130|16|toor dal,peanut,jaggery,kokum,mustard seeds,hing,ginger,green chilli
Sev Tameta|150|14|tomato,gram flour,mustard seeds,onion,garlic,red chilli
Jain Sev Tameta|155|14|tomato,gram flour,mustard seeds,jaggery,red chilli
Ringan Methi|155|18|brinjal,fenugreek,mustard seeds,garlic,red chilli
Bhinda Sambhariya|165|18|okra,gram flour,coconut,peanut,sesame,red chilli
Patra|120|14|gram flour,tamarind,jaggery,sesame,mustard seeds,red chilli
Dal Dhokli|160|20|toor dal,wheat flour,peanut,jaggery,ghee,mustard seeds,hing,red chilli
Bajra Rotla|50|10|millet flour,ghee
Phulka Roti|25|6|wheat flour,ghee
Vaghareli Khichdi|150|18|rice,moong dal,ghee,onion,garlic,peanut,mustard seeds,red chilli
Jain Moong Dal Khichdi|150|18|rice,moong dal,ghee,cumin,turmeric
Dudhi Kaju Sabzi|190|18|bottle gourd,cashew,sesame,jaggery,red chilli
Surti Locho|110|12|gram flour,curd,butter,onion,garlic,green chilli
Masala Khakhra|80|5|wheat flour,sesame,oil,red chilli
Gujarati Paneer Bhurji|230|16|paneer,tomato,capsicum,butter,cumin,green chilli`,

  "Maharashtrian": `
Kolhapuri Chicken|320|28|chicken,coconut,sesame,peanut,OG,many chillies
Kolhapuri Mutton|420|36|mutton,coconut,sesame,poppy seeds,OG,many chillies
Tambda Rassa|300|30|mutton,coconut,sesame,OG,many chillies
Pandhra Rassa|300|30|mutton,coconut milk,cashew,poppy seeds,sesame,OG,black pepper
Malvani Chicken Curry|325|28|chicken,coconut,poppy seeds,OG,red chilli,black pepper
Surmai Fry|360|18|fish,semolina,kokum,garlic,red chilli
Bombil Fry|290|16|fish,semolina,ginger,garlic,red chilli
Veg Kolhapuri|220|20|carrot,beans,peas,cauliflower,coconut,sesame,OG,many chillies
Bharli Vangi|190|22|brinjal,peanut,sesame,coconut,onion,garlic,jaggery,red chilli
Pithla Bhakri|150|16|gram flour,millet flour,onion,garlic,mustard seeds,green chilli
Zunka Bhakri|150|16|gram flour,millet flour,onion,garlic,mustard seeds,red chilli
Matki Usal|140|16|sprouts,coconut,onion,garlic,mustard seeds,red chilli
Amti Dal|130|16|toor dal,jaggery,kokum,mustard seeds,hing,coconut,red chilli
Masale Bhat|165|20|rice,brinjal,peas,cashew,ghee,coconut,mustard seeds,red chilli
Sabudana Khichdi|120|12|sabudana,peanut,potato,ghee,cumin,green chilli
Sabudana Vada|110|12|sabudana,peanut,potato,cumin,green chilli
Kanda Poha|80|10|poha,onion,peanut,mustard seeds,curry leaves,green chilli
Jain Poha|85|10|poha,peanut,peas,mustard seeds,curry leaves,green chilli
Thalipeeth|110|12|millet flour,gram flour,onion,butter,sesame,green chilli
Kothimbir Vadi|110|14|gram flour,coriander,sesame,peanut,green chilli
Batata Bhaji|130|14|potato,mustard seeds,curry leaves,green chilli
Puran Poli|95|12|wheat flour,chana dal,jaggery,ghee,cardamom
Anda Rassa|185|18|egg,coconut,OG,red chilli,black pepper`,

  "Desserts": `
Gulab Jamun|80|4|khoya,maida,milk,sugar,cardamom
Rasgulla|80|4|chhena,sugar,semolina
Rasmalai|110|4|chhena,milk,sugar,pistachio,almond,saffron
Gajar Halwa|120|6|carrot,milk,khoya,ghee,cashew,sugar
Moong Dal Halwa|130|6|moong dal,ghee,milk,almond,sugar
Kheer|100|4|rice,milk,sugar,almond,cardamom
Phirni|105|4|rice,milk,sugar,pistachio,saffron
Jalebi|90|8|maida,curd,ghee,sugar,saffron
Kulfi Malai|90|3|milk,khoya,sugar,pistachio,cardamom
Shahi Tukda|125|8|bread,ghee,milk,sugar,almond
Double Ka Meetha|125|8|bread,ghee,milk,sugar,cashew
Mango Fruit Cream|130|5|raisins,mango,sugar,cream,almond
Shrikhand|95|3|curd,sugar,saffron,pistachio
Mishti Doi|85|3|milk,curd,jaggery
Sandesh|90|3|chhena,sugar,pistachio
Semiya Payasam|95|5|vermicelli,milk,ghee,cashew,sugar
Mysore Pak|95|3|gram flour,ghee,sugar
Coconut Ladoo|85|3|coconut,condensed milk,cardamom
Fresh Fruit Salad|110|5|mango,banana,watermelon,orange,lemon
Coconut Jaggery Modak|95|8|rice flour,coconut,jaggery,cardamom
Chocolate Brownie|140|6|chocolate,maida,butter,egg,sugar`,

  "Beverages": `
Masala Chai|40|5|tea,milk,ginger,cardamom,sugar
Filter Coffee|50|5|coffee,milk,sugar
Cold Coffee|120|5|coffee,milk,ice cream,sugar
Sweet Lassi|90|4|curd,sugar,cardamom
Mango Lassi|110|5|curd,mango,sugar
Salted Lassi|80|4|curd,cumin,black salt
Masala Chaas|60|3|buttermilk,cumin,coriander,black salt,green chilli
Fresh Lime Soda|70|3|lemon,soda,sugar
Fresh Lime Water|60|3|lemon,water,sugar,black salt
Jaljeera|60|3|cumin,mint,tamarind,black salt,water
Aam Panna|75|3|mango,cumin,mint,black salt,sugar
Badam Milk|100|4|milk,almond,saffron,sugar
Rose Milk|80|3|milk,rose,sugar
Falooda|140|6|milk,vermicelli,basil seeds,rose,ice cream
Watermelon Juice|90|5|watermelon,lemon
Orange Juice|100|5|orange
Pineapple Juice|95|5|pineapple,sugar
Kokum Sharbat|70|3|kokum,sugar,cumin,black salt
Ginger Lemon Tea|50|5|tea,ginger,lemon,honey`,
};

export type ListedDish = {
  name: string;
  cuisine: string;
  price: number;
  prepMinutes: number;
  ingredients: string[];
};

export const DISH_LIST: ListedDish[] = Object.entries(LISTS).flatMap(([cuisine, text]) =>
  text
    .trim()
    .split("\n")
    .map((line) => {
      const [name, price, prep, ingredients] = line.split("|");
      if (!name || !price || !prep || !ingredients) throw new Error(`Bad dish line: ${line}`);
      return {
        name,
        cuisine,
        price: Number(price),
        prepMinutes: Number(prep),
        ingredients: ingredients.replace("OG", "onion,ginger,garlic").split(","),
      };
    }),
);
