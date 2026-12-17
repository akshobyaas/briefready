/**
 * Request + reply pairs used as test fixtures (pairs.test.ts) and by scripts/pairs.mjs: the cafe pair that
 * failed on the preview, and ten varied pairs written before any rule was changed for them.
 */
export interface Pair {
  name: string;
  request: string;
  reply: string;
}

export const CAFE: Pair = {
  name: 'cafe',
  request:
    'We are opening a small cafe in Saraswathipuram called Bean There. Need a simple site with menu and location map, and people should be able to reserve a table. My partner Kavya will write the text. Budget 18k. Opening on 20 January so site must be ready by 15th. No login stuff please. Also maybe instagram feed?',
  reply: 'pages - home, menu, contact. skip the instagram thing. 2 revisions. I decide everything. design should be warm brown colours, like blue tokai website.',
};

export const PAIRS: Pair[] = [
  {
    name: 'driving',
    request:
      'hi i run a driving school in hebbal, name is Safe Wheels. want website with course fees, timings and enquiry form. customers also should see car photos. budget 22k. need it done before 5th feb coz new batch starts 10 feb',
    reply: "5 pages. home, courses, fees, gallery, contact. hmm forget the gallery actually. my brother ravi will finalize. you write the text, i'll send car photos by monday",
  },
  {
    name: 'sweets',
    request:
      'Bhaiya meri mithai ki dukaan hai, Gupta Sweets, Indore mein. Website chahiye jisme menu ho aur log online order kar sake. UPI payment bhi chahiye. Rakhi se pehle live hona chahiye. budget 30 hazaar tak',
    reply: 'payment hata do, sirf WhatsApp pe order lenge. 4 page theek hai. Haldiram jaisi website chahiye look mein. 8 august tak ready chahiye',
  },
  {
    name: 'grooming',
    request:
      'need a webiste for my pet grooming bussiness PawFect. ppl shud be able to book appoinments and see prices. no shoping cart. also chat maybe. launch by 28th',
    reply: 'budget is 25000. drop the chat thing. 3 pgs - home, services, contact. my frnd has a site like petsworld.com, want similar look. 1 revision enough',
  },
  {
    name: 'ngo',
    request:
      "We're a small NGO called Green Hands working on lake cleaning in Bengaluru. We'd like a website with a donate button, volunteer sign-up form and an events calendar. English and Kannada. Our trustee Mrs. Shanta signs off on everything. World Environment Day is 5 June, so it has to be live by 1 June.",
    reply: "Budget is fixed at 40,000. No need for the events calendar, we'll use Facebook. 6 pages max. We already have the domain greenhands.org. Colours: green and earthy brown.",
  },
  {
    name: 'tiffin',
    request:
      "looking to get an app made for my tiffin service, Amma's Kitchen. customers choose weekly plan, pay online and track delivery. android only for now. budget between 60k and 80k. first version in 6 weeks",
    reply:
      'screens - login, menu, plan, payment, profile. remove the delivery tracking, too costly. 6 weeks is fine. go with 70k. I will send the logo and photos this weekend',
  },
  {
    name: 'property',
    request:
      'i am a property dealer in whitefield. want simple website to list flats for rent and sale with photos and map. people fill form and i call them. dont want online payment. need within 10 days. 15k is my limit',
    reply: 'actually make it 3 weeks, no rush. remove the map. add whatsapp button instead. home, listings, contact pages. i will check and approve. dark blue and white',
  },
  {
    name: 'wedding',
    request:
      'Getting married on 14 Feb! Want a one page invite website with our story, photo gallery, venue map and RSVP form. Should be up by 20 Jan so we can send to guests. Budget 8k',
    reply: 'scrap the gallery, too many photos. rsvp should go to my email. colours pink and gold. me and my fiance both will approve. 2 rounds ok. text is ready already, will send tomorrow',
  },
  {
    name: 'physio',
    request:
      'Dr Meena here, physiotherapy clinic in Mysore. Patients should be able to book appointment slots online. Also blog for tips. Site must go live on or before the 10th. Budget approx 35k',
    reply:
      'blog not required now. 35k final. pages: home, about, services, book, contact. like the apollo clinic website but simpler. my assistant sends the text by friday. login not needed for patients',
  },
  {
    name: 'boutique',
    request:
      'we already have an instagram page for our boutique Rangoli Threads, now want proper online shop. cash on delivery + upi. around 60 products. wishlist if possible. diwali sale starts 1 nov so store should be ready by mid october',
    reply: 'leave the wishlist. exactly 60 products. budget 50k. cod also not needed, only upi. reference - nykaa fashion. 3 revisions. who will do hosting?',
  },
  {
    name: 'homestay',
    request: 'Coorg alli namma homestay ide, Misty Hills antha. Ondu website beku, rooms photos, price mattu booking form irbeku. January 26 olage ready agbeku. Budget 20 savira.',
    reply: 'map beda, booking form saaku. 4 page saaku - home, rooms, gallery, contact. design airbnb tara irli. naane approve maadtini. 2 sala change maadbahudu',
  },
];

/** Written after the rules were changed for the ten pairs above, to see how they do on new text. */
export const FRESH: Pair[] = [
  {
    name: 'hindi',
    request: 'मुझे अपनी बेकरी के लिए वेबसाइट चाहिए, नाम है मीठा घर। मेनू और फोटो गैलरी चाहिए। लॉगिन नहीं चाहिए। बजट 20 हजार है।',
    reply: 'गैलरी हटा दो। 3 पेज - होम, मेनू, संपर्क। 10 मार्च तक तैयार चाहिए। मैं खुद अप्रूव करूंगा।',
  },
  {
    name: 'kannada',
    request: 'ನಮ್ಮ ಹೋಟೆಲ್‌ಗೆ ಒಂದು ವೆಬ್‌ಸೈಟ್ ಬೇಕು. ಮೆನು ಮತ್ತು ಟೇಬಲ್ ಬುಕಿಂಗ್ ಇರಬೇಕು. ಆನ್‌ಲೈನ್ ಪೇಮೆಂಟ್ ಬೇಡ. ಬಜೆಟ್ 25 ಸಾವಿರ.',
    reply: 'ಟೇಬಲ್ ಬುಕಿಂಗ್ ಬೇಡ. ಫೆಬ್ರವರಿ 5 ರೊಳಗೆ ಬೇಕು. 4 pages saaku. colours red and gold.',
  },
  {
    name: 'furniture',
    request:
      'My dad runs a furniture showroom in Hubli called Woodcraft. We want a website with a product catalogue, enquiry form and maybe a 3d room viewer. Shop anniversary is on 12 March, must be online before the 8th. Around 30-40k.',
    reply: "ditch the 3d viewer, sounds expensive. 35k is ok. 4 pages: home, catalogue, about us, contact. Look and feel similar to urban ladder. Dad will sign off. Also don't need the enquiry form, just a call button",
  },
  {
    name: 'yogi',
    request: 'hello need webpage for my music classes, guitar n keyboard. student can register online n pay fees. 12k budget. start date of new term 1st june so b4 that. no blog',
    reply: '1 page only is fine. take out the fee payment, they pay cash. green theme. changes max 2 times. my number should show on top',
  },
  {
    name: 'travel',
    request:
      "Hi! We're a travel agency named Hill Trails. Looking for a site to show tour packages, customer reviews and a trip calendar. Login for agents too. Should be done in a month. Our budget is 60 thousand.",
    reply: 'on second thought no calendar, and no agent login either. pages would be home, packages, reviews, contact. inspired by the thrillophilia site. 2 revisions, me and my co founder will decide together',
  },
  // written last, after every rule change
  {
    name: 'turf',
    request:
      'We have a cricket turf near Electronic City, name - Boundary Box. Customers should be able to check free slots and reserve the ground, pay advance by gpay. Also perhaps a tournament page. Must go live by 25th. Budget max 45k.',
    reply: 'cut the tournament stuff for now. remove the advance payment also, we take cash. pages - home, slots, rules, contact us. black and neon green, same style as playo app. my manager Suresh will give final ok',
  },
  {
    name: 'tailor',
    request:
      'mai tailor hu, chhoti si dukaan hai. ek simple website banani hai jisme photos aur whatsapp button ho. login ki zarurat nahi. 10-12 hazar tak. diwali se pehle',
    reply: 'photos hum bhej denge. 3 page kaafi hai - home, kaam, contact. whatsapp button rehne do, sirf call button. 20 october tak chahiye',
  },
  {
    name: 'library',
    request:
      'Our housing society library needs a small site. Members search books, see new arrivals, and maybe reserve a book. Treasurer approves the spend. Nothing fancy. Budget 9,000. Annual general meeting is on 30 March and we want to show it there.',
    reply: 'no need for reserving books. home, search, new arrivals and contact pages. live before 28 march. 1 round of changes is enough, secretary will write the content',
  },
];

/** Failed on the preview: "pickup and drop option" was read as "drop option", and the booking was only under Project. */
export const BIKE_SERVICE =
  'hello sir, i have a bike service center near hebbal ring road. want a website so customers can book service slot online and see our prices for general service, oil change etc. also pickup and drop option. my son will give photos of the garage. keep it simple and professional. can spend 15k max. need it in 2-3 weeks. dont want any app, only website.';
