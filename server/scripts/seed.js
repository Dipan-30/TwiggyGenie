import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { Restaurant, Dish } from '../src/models/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../data');

export async function runSeed({ closeConnection = true } = {}) {
  await connectDb();

  const [restaurantsRaw, dishesRaw] = await Promise.all([
    fs.readFile(path.join(dataDir, 'restaurants.json'), 'utf8'),
    fs.readFile(path.join(dataDir, 'dishes.json'), 'utf8'),
  ]);

  const restaurants = JSON.parse(restaurantsRaw);
  const dishes = JSON.parse(dishesRaw);

  const restaurantOps = restaurants.map((r) => ({
    updateOne: {
      filter: { id: r.id },
      update: {
        $set: {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description || '',
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          open_hours: r.open_hours,
          is_open: Boolean(r.is_open),
          price_band: r.price_band,
        },
      },
      upsert: true,
    },
  }));

  const dishOps = dishes.map((d) => ({
    updateOne: {
      filter: { id: d.id },
      update: {
        $set: {
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          veg_type: d.veg_type,
          jain_friendly: Boolean(d.jain_friendly),
          spice_level: d.spice_level,
          allergens: Array.isArray(d.allergens) ? d.allergens : [],
          price: d.price,
          prep_minutes: d.prep_minutes,
          rating: d.rating,
        },
      },
      upsert: true,
    },
  }));

  await Restaurant.bulkWrite(restaurantOps, { ordered: false });
  await Dish.bulkWrite(dishOps, { ordered: false });
  await Promise.all([Restaurant.syncIndexes(), Dish.syncIndexes()]);

  const [restaurantCount, dishCount, closedCount, overnightCount] = await Promise.all([
    Restaurant.countDocuments(),
    Dish.countDocuments(),
    Restaurant.countDocuments({ is_open: false }),
    Restaurant.countDocuments({ open_hours: '18:00-02:00' }),
  ]);

  if (closeConnection) {
    await disconnectDb();
  }

  return { restaurantCount, dishCount, closedCount, overnightCount };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runSeed()
    .then((summary) => {
      console.log('Seed complete:', summary);
    })
    .catch(async (err) => {
      console.error('Seed failed:', err.message);
      await disconnectDb();
      process.exit(1);
    });
}
