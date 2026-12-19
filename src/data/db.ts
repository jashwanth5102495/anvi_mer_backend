import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import { Commodity, ContainerTracking, OrderRequest, MobileAppUser, FarmerListing, SpecialProduct, AdminMobileStats, DocumentFile } from '../types/index.js';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Data store file location (works in container, Docker, Railway volume, and locally)
const DATA_DIR = path.resolve(__dirname, '../../data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

// Initialize PostgreSQL Connection Pool if DATABASE_URL is configured (Railway Postgres node)
let pool: pg.Pool | null = null;
let pgConnected = false;

if (process.env.DATABASE_URL) {
  try {
    const isInternal = process.env.DATABASE_URL.includes('railway.internal');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: isInternal ? false : (process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false)
    });
    console.log('[DB] PostgreSQL pool configured with DATABASE_URL');
  } catch (err) {
    console.error('[DB] Failed to configure PostgreSQL pool:', err);
  }
}

interface DatabaseSchema {
  users: MobileAppUser[];
  commodities: Commodity[];
  farmerListings: FarmerListing[];
  specialProducts: SpecialProduct[];
  orders: OrderRequest[];
  containers: Record<string, ContainerTracking>;
}

// Initial seed data when database is first created
const INITIAL_COMMODITIES: Commodity[] = [
  {
    id: 'sona-masoori-steam',
    name: 'Sona Masoori Steam Rice',
    category: 'rice',
    origin: 'Kurnool / Bellary, India',
    moq: '20 MT MOQ · 25kg PP Bags',
    packaging: '25kg / 50kg PP Bags',
    price: '$82.00',
    specifications: {
      'Grain Length': '5.20 mm',
      'Moisture': 'Under 12.5%',
      'Damaged': 'Under 0.5%',
      'Cleaning': 'Machine Sortex 100%'
    },
    image: '/assets/rice_sona_steam.png',
    inStock: true,
    transitPorts: ['Chennai Port', 'Krishnapatnam Port']
  },
  {
    id: '1-year-raw-sona',
    name: '1 Year Old Raw Sona Masoori',
    category: 'rice',
    origin: 'Kurnool, Andhra Pradesh, India',
    moq: '25 MT FCL · 25/50kg Bags',
    packaging: '25kg / 50kg Non-Woven BoPP Bags',
    price: '$88.00',
    specifications: {
      'Aging': 'Naturally Aged 12+ Months in Silos',
      'Grain Length': '5.20 mm',
      'Moisture': 'Under 11.5%',
      'Purity': '96%+'
    },
    image: '/assets/one_year.png',
    inStock: true,
    transitPorts: ['Krishnapatnam Port', 'Chennai Port']
  },
  {
    id: 'boiled-sona-masoori',
    name: 'Boiled Sona Masoori Rice',
    category: 'rice',
    origin: 'Kakinada / Guntur, Andhra Pradesh',
    moq: '25 MT · Jute / PP Bags',
    packaging: '25kg / 50kg Export Master Bags',
    price: '$79.00',
    specifications: {
      'Process': 'Parboiled Golden Kernel',
      'Grain Length': '5.15 mm',
      'Moisture': 'Under 13%',
      'Sortex': '100% Machine Cleaned'
    },
    image: '/assets/rice_boiled_sona.png',
    inStock: true,
    transitPorts: ['Kakinada Port', 'Chennai Port']
  },
  {
    id: '1121-xxl-basmati-rice',
    name: 'Traditional 1121 XXL Basmati Rice',
    category: 'rice',
    origin: 'Haryana & Punjab, India',
    moq: '25 MT (1x40ft HC FCL)',
    packaging: '10kg / 20kg / 25kg BoPP Bags',
    price: '$98.00',
    specifications: {
      'Average Grain Length': '8.35 mm+',
      'Moisture': 'Under 11.5%',
      'Elongation': '2.5x Post Cooking',
      'Purity': '95%+'
    },
    image: '/assets/rice.webp',
    inStock: true,
    transitPorts: ['Mundra Port', 'JNPT Nhava Sheva']
  },
  {
    id: '1-yr-hmt-sona-raw',
    name: '1 Year Old HMT Sona Raw',
    category: 'rice',
    origin: 'Telangana & Andhra Pradesh, India',
    moq: '20 MT · 25kg PP Bags',
    packaging: '25kg PP Bags',
    price: '$80.00',
    specifications: {
      'Grain Length': '5.40 mm',
      'Quality': 'Heirloom Table Rice',
      'Moisture': 'Under 11.5%',
      'Broken': 'Under 1.0%'
    },
    image: '/assets/rice_hmt_sona.png',
    inStock: true,
    transitPorts: ['Chennai Port']
  },
  {
    id: 'kolam-steam-rice',
    name: 'Kolam Steam Rice',
    category: 'rice',
    origin: 'Gujarat & Maharashtra, India',
    moq: '25 MT · Export Master Bags',
    packaging: '25kg / 50kg Bags',
    price: '$75.00',
    specifications: {
      'Grain Length': '4.90 mm',
      'Texture': 'Fluffy Non-Sticky',
      'Moisture': 'Under 12.5%'
    },
    image: '/assets/rice_kolam_steam.png',
    inStock: true,
    transitPorts: ['JNPT', 'Mundra Port']
  },
  {
    id: 'custom-mill-specification',
    name: 'Custom Mill Specification Rice',
    category: 'rice',
    origin: 'Custom Sourced AP / Punjab Mills',
    moq: '50 MT · Private Label BOPP Bags',
    packaging: '5kg to 50kg Private Label',
    price: '$85.00',
    specifications: {
      'Specs': 'Tailored Sortex & Broken Tolerance',
      'Packaging': 'OEM Private Label Branding',
      'Purity': 'Up to 98%'
    },
    image: '/assets/r/Custom Mill Specification.png',
    inStock: true,
    transitPorts: ['Mundra', 'Chennai', 'Kakinada']
  },
  {
    id: 'ruby-pomegranate',
    name: 'Fresh Bhagwa Ruby Red Pomegranates',
    category: 'fruits',
    origin: 'Solapur, Maharashtra, India',
    moq: '10 MT MOQ · 5kg CFB',
    packaging: '3.5kg / 5kg Cartons with Net Sleeves',
    price: '$98.00',
    specifications: {
      'Brix': '16.0%+',
      'Arils': 'Deep Ruby Red',
      'Certification': 'GlobalG.A.P. & APEDA Certified'
    },
    image: '/assets/pomegranate.webp',
    inStock: true,
    transitPorts: ['JNPT Nhava Sheva']
  },
  {
    id: 'g4-green-chilly',
    name: 'Fresh Green Chilly (G4)',
    category: 'chilly',
    origin: 'Guntur, Andhra Pradesh, India',
    moq: '10 MT MOQ · 4kg CFB',
    packaging: '4kg Ventilated CFB Cartons',
    price: '$45.00',
    specifications: {
      'Length': '8 - 12 cm',
      'Pre-cooling': 'Rapid air 8°C - 10°C at 85% RH',
      'Pungency': 'High SHU'
    },
    image: '/assets/green_chilly.webp',
    inStock: true,
    transitPorts: ['JNPT Nhava Sheva', 'Mundra Port']
  },
  {
    id: 'organic-makhana',
    name: 'Organic Popped Makhana',
    category: 'makhana',
    origin: 'Mithila Region, Bihar, India',
    moq: '5 MT MOQ · Food Grade Bags',
    packaging: '10kg Nitrogen Flushed Barrier Foil Bags',
    price: '$72.00',
    specifications: {
      'Grading': '5-6 Sutta Jumbo Foxnuts',
      'Moisture': 'Under 8%',
      'Certification': '100% Organic Gluten-Free'
    },
    image: '/assets/makhana.webp',
    inStock: true,
    transitPorts: ['Kolkata Port', 'Mundra Port']
  },
  {
    id: 'thompson-seedless-grapes',
    name: 'Thompson Seedless Table Grapes',
    category: 'fruits',
    origin: 'Nashik, Maharashtra, India',
    moq: '12 MT Reefer · 500g Punnets',
    packaging: '500g Punnets in Master Reefer Cartons',
    price: '$64.00',
    specifications: {
      'Brix': '17°+',
      'Preservation': 'Dual Release SO2 Pads',
      'Size': '16 - 18 mm+'
    },
    image: '/assets/grapes.webp',
    inStock: true,
    transitPorts: ['JNPT Nhava Sheva']
  },
  {
    id: 'taiwan-pink-guava',
    name: 'Fresh Taiwan Pink Guavas',
    category: 'fruits',
    origin: 'Andhra Pradesh & Karnataka, India',
    moq: '10 MT MOQ · Foam Net Pack',
    packaging: '5kg Ventilated Master Box with Foam Sleeves',
    price: '$52.00',
    specifications: {
      'Flesh': 'Fragrant Pink Crisp Flesh',
      'Protection': 'Individually Foam Netted'
    },
    image: '/assets/guava.webp',
    inStock: true,
    transitPorts: ['Chennai Port', 'JNPT']
  },
  {
    id: 'black-tiger-prawns',
    name: 'Black Tiger Sea Prawns',
    category: 'marine',
    origin: 'Coastal Andhra Pradesh, India',
    moq: '10 MT Reefer · 1kg Retail Block',
    packaging: '10x1kg Master Export Reefer Cartons',
    price: '$110.00',
    specifications: {
      'Grade': 'U/15 Headless Shell-On',
      'Freezing': 'IQF Blast Frozen at -40°C',
      'Certification': 'MPEDA & EU Export Approved'
    },
    image: '/assets/prawns.png',
    inStock: true,
    transitPorts: ['Visakhapatnam Port', 'Cochin Port']
  }
];

// Production standard: No hardcoded demo users. Only admin-provisioned live accounts.
const INITIAL_USERS: MobileAppUser[] = [];

const INITIAL_FARMER_LISTINGS: FarmerListing[] = [];

const INITIAL_SPECIAL_PRODUCTS: SpecialProduct[] = [
  {
    id: 'sona-masoori-steam', grade: 'Grade 1', name: 'Sona Masoori Steam', code: 'SMS-STM',
    grainLength: '5.20 mm', purity: '95%+', moisture: '≤ 12.5%', broken: '≤ 1.0%',
    description: 'Premium, long-grain, lightweight and versatile — ideal for export.',
    image: 'Sona Masoori Steam.webp'
  },
  {
    id: 'sona-masoori-raw-aged', grade: 'Grade 2', name: '1 year old Raw Sona Masoori', code: 'SMS-RAW-1YR',
    grainLength: '5.20 mm', purity: '96%+', moisture: '≤ 11.5%', broken: '≤ 1.0%',
    description: 'Naturally aged 12+ months in monitored silos. Non-sticky, authentic sweet taste.',
    image: 'Raw Sona Masoori.webp'
  },
  {
    id: 'sona-masoori-boiled', grade: 'Grade 3', name: 'Boiled Sona Masoori', code: 'SMS-BLD',
    grainLength: '5.15 mm', purity: '94%+', moisture: '≤ 12.0%', broken: '≤ 1.0%',
    description: 'Nutritive parboiled golden grains, firm texture with high volumetric yield.',
    image: 'Boiled Sona.webp'
  },
  {
    id: 'hmt-sona-raw-aged', grade: 'Grade 4', name: '1 year old HMT Sona Raw', code: 'HMT-RAW-1YR',
    grainLength: '5.40 mm', purity: '96%+', moisture: '≤ 11.5%', broken: '≤ 1.0%',
    description: 'Super-slender heirloom HMT variety aged 1 year. Distinct pearl-sheen and delicate texture.',
    image: 'HMT Sona Raw.webp'
  },
  {
    id: 'kolam-steam', grade: 'Grade 5', name: 'Kolam Steam', code: 'KLM-STM',
    grainLength: '4.90 mm', purity: '93%+', moisture: '≤ 12.5%', broken: '≤ 1.5%',
    description: 'Silky smooth small-to-medium grains with steam-white polish. Non-greasy fluffy cooking.',
    image: 'Kolam Steam.webp'
  },
  {
    id: 'custom-mill-spec', grade: 'Grade 6', name: 'Custom Mill Specification', code: 'CUSTOM-OEM',
    grainLength: 'Custom Specs', purity: 'Up to 98%', moisture: 'Tailored', broken: '1% - 5%',
    description: 'Customized polish, single/double sortex clean, private label packaging (5kg–50kg BOPP).',
    image: 'Custom Mill Specification.webp'
  }
];


const INITIAL_CONTAINERS: Record<string, ContainerTracking> = {};


class DatabaseService {
  private data: DatabaseSchema;

  constructor() {
    this.data = this.loadData();
    if (pool) {
      this.initPostgres();
    }
  }

  private async initPostgres(): Promise<void> {
    if (!pool) return;
    try {
      const client = await pool.connect();
      pgConnected = true;
      console.log('[DB] Connected to PostgreSQL successfully!');

      // Create production tables
      await client.query(`
        CREATE TABLE IF NOT EXISTS anvi_mobile_users (
          id VARCHAR(100) PRIMARY KEY,
          user_id VARCHAR(100) UNIQUE NOT NULL,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS anvi_farmer_listings (
          id VARCHAR(100) PRIMARY KEY,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS anvi_special_products (
          id VARCHAR(100) PRIMARY KEY,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS anvi_orders (
          id VARCHAR(100) PRIMARY KEY,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      // Read persistent users from PostgreSQL
      const userRes = await client.query('SELECT data FROM anvi_mobile_users ORDER BY created_at DESC');
      if (userRes.rows.length > 0) {
        console.log(`[DB] Loaded ${userRes.rows.length} mobile accounts from PostgreSQL`);
        this.data.users = userRes.rows.map(r => r.data);
        this.saveData();
      } else if (this.data.users.length > 0) {
        for (const u of this.data.users) {
          await client.query(
            'INSERT INTO anvi_mobile_users (id, user_id, data) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING',
            [u.id, u.userId, JSON.stringify(u)]
          );
        }
      }

      // Read persistent farmer listings from PostgreSQL
      const listingRes = await client.query('SELECT data FROM anvi_farmer_listings ORDER BY created_at DESC');
      if (listingRes.rows.length > 0) {
        console.log(`[DB] Loaded ${listingRes.rows.length} farmer listings from PostgreSQL`);
        this.data.farmerListings = listingRes.rows.map(r => r.data);
        this.saveData();
      } else if (this.data.farmerListings.length > 0) {
        for (const l of this.data.farmerListings) {
          await client.query(
            'INSERT INTO anvi_farmer_listings (id, data) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
            [l.id, JSON.stringify(l)]
          );
        }
      }

      // Read persistent special products from PostgreSQL
      const specialRes = await client.query('SELECT data FROM anvi_special_products ORDER BY created_at ASC');
      if (specialRes.rows.length > 0) {
        console.log(`[DB] Loaded ${specialRes.rows.length} special products from PostgreSQL`);
        this.data.specialProducts = specialRes.rows.map(r => r.data);
        this.saveData();
      } else {
        for (const sp of this.data.specialProducts) {
          await client.query(
            'INSERT INTO anvi_special_products (id, data) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
            [sp.id, JSON.stringify(sp)]
          );
        }
      }

      // Read persistent orders from PostgreSQL
      const orderRes = await client.query('SELECT data FROM anvi_orders ORDER BY created_at DESC');
      if (orderRes.rows.length > 0) {
        console.log(`[DB] Loaded ${orderRes.rows.length} orders from PostgreSQL`);
        this.data.orders = orderRes.rows.map(r => r.data);
        this.saveData();
      } else if (this.data.orders.length > 0) {
        for (const o of this.data.orders) {
          await client.query(
            'INSERT INTO anvi_orders (id, data) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
            [o.id, JSON.stringify(o)]
          );
        }
      }

      client.release();
    } catch (err) {
      console.error('[DB] PostgreSQL initialization error:', err);
      pgConnected = false;
    }
  }

  private loadData(): DatabaseSchema {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }

      if (fs.existsSync(STORE_FILE)) {
        const raw = fs.readFileSync(STORE_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          users: parsed.users || INITIAL_USERS,
          commodities: parsed.commodities || INITIAL_COMMODITIES,
          farmerListings: parsed.farmerListings || INITIAL_FARMER_LISTINGS,
          specialProducts: parsed.specialProducts || INITIAL_SPECIAL_PRODUCTS,
          orders: parsed.orders || [],
          containers: parsed.containers || INITIAL_CONTAINERS
        };
      }
    } catch (err) {
      console.error('[DB] Error reading store file, initializing with fresh schema:', err);
    }

    // Default initialization
    const initialSchema: DatabaseSchema = {
      users: INITIAL_USERS,
      commodities: INITIAL_COMMODITIES,
      farmerListings: INITIAL_FARMER_LISTINGS,
      specialProducts: INITIAL_SPECIAL_PRODUCTS,
      orders: [],
      containers: INITIAL_CONTAINERS
    };

    this.saveData(initialSchema);
    return initialSchema;
  }

  private saveData(dataToSave?: DatabaseSchema): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const data = dataToSave || this.data;
      fs.writeFileSync(STORE_FILE, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      console.error('[DB] Failed to save store file:', err);
    }
  }

  // --- USER OPERATIONS ---
  public getUsers(roleFilter?: 'buyer' | 'farmer'): MobileAppUser[] {
    if (roleFilter) {
      return this.data.users.filter(u => u.role === roleFilter);
    }
    return this.data.users;
  }

  public getUserById(id: string): MobileAppUser | undefined {
    return this.data.users.find(u => u.id === id || u.userId.toLowerCase() === id.toLowerCase());
  }

  public getUserByLogin(identifier: string): MobileAppUser | undefined {
    const clean = identifier.trim().toLowerCase();
    return this.data.users.find(
      u => u.userId.toLowerCase() === clean || u.email.toLowerCase() === clean
    );
  }

  public createUser(userData: Omit<MobileAppUser, 'id' | 'createdAt'>): MobileAppUser {
    const newUser: MobileAppUser = {
      id: `usr_${userData.role}_${Date.now().toString().slice(-6)}`,
      ...userData,
      status: userData.status || 'ACTIVE',
      createdAt: new Date().toISOString()
    };

    this.data.users.unshift(newUser);
    this.saveData();

    if (pool && pgConnected) {
      pool.query(
        'INSERT INTO anvi_mobile_users (id, user_id, data) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET data = $3, updated_at = NOW()',
        [newUser.id, newUser.userId, JSON.stringify(newUser)]
      ).catch(err => console.error('[DB] Postgres insert user error:', err));
    }

    return newUser;
  }

  public updateUser(id: string, updates: Partial<MobileAppUser>): MobileAppUser | null {
    const userIndex = this.data.users.findIndex(u => u.id === id || u.userId.toLowerCase() === id.toLowerCase());
    if (userIndex === -1) return null;

    this.data.users[userIndex] = {
      ...this.data.users[userIndex],
      ...updates
    };

    const updatedUser = this.data.users[userIndex];
    this.saveData();

    if (pool && pgConnected) {
      pool.query(
        'UPDATE anvi_mobile_users SET data = $1, updated_at = NOW() WHERE id = $2 OR user_id = $2',
        [JSON.stringify(updatedUser), id]
      ).catch(err => console.error('[DB] Postgres update user error:', err));
    }

    return updatedUser;
  }

  public deleteUser(id: string): boolean {
    const prevLen = this.data.users.length;
    this.data.users = this.data.users.filter(u => u.id !== id && u.userId.toLowerCase() !== id.toLowerCase());
    if (this.data.users.length !== prevLen) {
      this.saveData();

      if (pool && pgConnected) {
        pool.query(
          'DELETE FROM anvi_mobile_users WHERE id = $1 OR user_id = $1',
          [id]
        ).catch(err => console.error('[DB] Postgres delete user error:', err));
      }

      return true;
    }
    return false;
  }

  // --- COMMODITY OPERATIONS ---
  public getCommodities(): Commodity[] {
    return this.data.commodities;
  }

  // --- FARMER LISTINGS OPERATIONS ---
  public getFarmerListings(): FarmerListing[] {
    return this.data.farmerListings;
  }

  public createFarmerListing(listing: Omit<FarmerListing, 'id' | 'createdAt' | 'rfqCount'>): FarmerListing {
    const newListing: FarmerListing = {
      id: `farm_lot_${Date.now()}`,
      ...listing,
      rfqCount: 0,
      createdAt: new Date().toISOString()
    };
    this.data.farmerListings.unshift(newListing);

    // Automatically make farmer-listed produce available in Buyer Commodities Catalog
    const categoryLower = (newListing.category || 'rice').toLowerCase();
    const commodityCategory: Commodity['category'] = 
      ['rice', 'chilly', 'fruits', 'makhana', 'grapes', 'marine'].includes(categoryLower)
        ? (categoryLower as any)
        : 'rice';

    const cleanPrice = newListing.priceUsd 
      ? newListing.priceUsd 
      : newListing.askingPrice.includes('$')
        ? newListing.askingPrice
        : `$${Math.max(45, Math.round(parseInt(newListing.askingPrice.replace(/\D/g, '') || '4000') / 50))}.00`;

    const newCommodity: Commodity = {
      id: newListing.id,
      name: newListing.cropName,
      category: commodityCategory,
      origin: `${newListing.farmLocation} · ${newListing.mandiHub}`,
      moq: newListing.lotQuantity || '10 MT MOQ',
      packaging: newListing.packaging || '50kg PP Bags',
      specifications: {
        variety: newListing.variety,
        grade: newListing.verifiedGrade,
        moistureOrSpecs: newListing.moistureOrSpecs,
        harvestDate: newListing.harvestDate,
        farmer: newListing.farmerName,
      },
      image: newListing.image || 'preset-steam-sona',
      inStock: true,
      transitPorts: ['Krishnapatnam / Chennai Port', 'Mundra Port'],
      price: cleanPrice,
    };

    // Add directly to commodities catalog for buyers
    this.data.commodities = [newCommodity, ...this.data.commodities.filter(c => c.id !== newCommodity.id)];

    this.saveData();

    if (pool && pgConnected) {
      pool.query(
        'INSERT INTO anvi_farmer_listings (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2',
        [newListing.id, JSON.stringify(newListing)]
      ).catch(err => console.error('[DB] Postgres insert listing error:', err));
    }

    return newListing;
  }

  public deleteFarmerListing(id: string): boolean {
    const prevLen = this.data.farmerListings.length;
    this.data.farmerListings = this.data.farmerListings.filter(l => l.id !== id);
    this.data.commodities = this.data.commodities.filter(c => c.id !== id);
    if (this.data.farmerListings.length !== prevLen) {
      this.saveData();
      if (pool && pgConnected) {
        pool.query('DELETE FROM anvi_farmer_listings WHERE id = $1', [id])
          .catch(err => console.error('[DB] Postgres delete listing error:', err));
        pool.query('DELETE FROM anvi_commodities WHERE id = $1', [id])
          .catch(err => console.error('[DB] Postgres delete commodity error:', err));
      }
      return true;
    }
    return false;
  }

  // --- SPECIAL PRODUCTS OPERATIONS ---
  public getSpecialProducts(): SpecialProduct[] {
    return this.data.specialProducts;
  }

  // Add any of the 6 default rice grades that are missing (by id).
  public seedSpecialDefaults(): SpecialProduct[] {
    let changed = false;
    for (const def of INITIAL_SPECIAL_PRODUCTS) {
      if (!this.data.specialProducts.some((p) => p.id === def.id)) {
        const item: SpecialProduct = { ...def, createdAt: new Date().toISOString() };
        this.data.specialProducts.push(item);
        changed = true;
        if (pool && pgConnected) {
          pool.query(
            'INSERT INTO anvi_special_products (id, data) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
            [item.id, JSON.stringify(item)]
          ).catch(err => console.error('[DB] Postgres seed special product error:', err));
        }
      }
    }
    if (changed) this.saveData();
    return this.data.specialProducts;
  }

  public createSpecialProduct(product: Omit<SpecialProduct, 'id' | 'createdAt' | 'updatedAt'>): SpecialProduct {
    const newProduct: SpecialProduct = {
      id: `special_${Date.now()}`,
      ...product,
      createdAt: new Date().toISOString()
    };
    this.data.specialProducts.push(newProduct);
    this.saveData();
    if (pool && pgConnected) {
      pool.query(
        'INSERT INTO anvi_special_products (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2',
        [newProduct.id, JSON.stringify(newProduct)]
      ).catch(err => console.error('[DB] Postgres insert special product error:', err));
    }
    return newProduct;
  }

  public updateSpecialProduct(id: string, updates: Partial<SpecialProduct>): SpecialProduct | null {
    const idx = this.data.specialProducts.findIndex(p => p.id === id);
    if (idx === -1) return null;
    const updated: SpecialProduct = {
      ...this.data.specialProducts[idx],
      ...updates,
      id,
      updatedAt: new Date().toISOString()
    };
    this.data.specialProducts[idx] = updated;
    this.saveData();
    if (pool && pgConnected) {
      pool.query(
        'INSERT INTO anvi_special_products (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2',
        [updated.id, JSON.stringify(updated)]
      ).catch(err => console.error('[DB] Postgres update special product error:', err));
    }
    return updated;
  }

  public deleteSpecialProduct(id: string): boolean {
    const prevLen = this.data.specialProducts.length;
    this.data.specialProducts = this.data.specialProducts.filter(p => p.id !== id);
    if (this.data.specialProducts.length !== prevLen) {
      this.saveData();
      if (pool && pgConnected) {
        pool.query('DELETE FROM anvi_special_products WHERE id = $1', [id])
          .catch(err => console.error('[DB] Postgres delete special product error:', err));
      }
      return true;
    }
    return false;
  }

  // --- ORDER OPERATIONS ---
  public getOrders(): OrderRequest[] {
    return this.data.orders;
  }

  public createOrder(orderData: Partial<OrderRequest>): OrderRequest {
    const newOrder: OrderRequest = {
      id: orderData.orderId || orderData.id || `ORD-${Date.now().toString().slice(-6)}`,
      status: orderData.status || 'PENDING_REVIEW',
      createdAt: new Date().toISOString(),
      ...orderData,
    };
    this.data.orders.unshift(newOrder);
    this.saveData();

    if (pool && pgConnected) {
      pool.query(
        'INSERT INTO anvi_orders (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2',
        [newOrder.id, JSON.stringify(newOrder)]
      ).catch(err => console.error('[DB] Postgres insert order error:', err));
    }

    return newOrder;
  }

  public updateOrder(id: string, updates: Partial<OrderRequest>): OrderRequest | null {
    const orderIndex = this.data.orders.findIndex(o => o.id === id || o.orderId === id);
    if (orderIndex === -1) return null;

    this.data.orders[orderIndex] = {
      ...this.data.orders[orderIndex],
      ...updates
    };
    const updated = this.data.orders[orderIndex];
    this.saveData();

    if (pool && pgConnected) {
      pool.query(
        'UPDATE anvi_orders SET data = $1 WHERE id = $2',
        [JSON.stringify(updated), updated.id]
      ).catch(err => console.error('[DB] Postgres update order error:', err));
    }

    return updated;
  }

  public updateOrderStatus(id: string, status: OrderRequest['status']): OrderRequest | null {
    return this.updateOrder(id, { status });
  }

  // --- DOCUMENT LOOKUP (buyer KYC docs + order compliance docs) ---
  public getDocument(docId: string): DocumentFile | undefined {
    for (const user of this.data.users) {
      if (!user.documents) continue;
      for (const key of Object.keys(user.documents)) {
        if (user.documents[key]?.id === docId) return user.documents[key];
      }
    }
    for (const order of this.data.orders) {
      if (order.documents) {
        for (const key of Object.keys(order.documents)) {
          if (order.documents[key]?.id === docId) return order.documents[key];
        }
      }
      if (order.paymentDocuments) {
        for (const key of Object.keys(order.paymentDocuments)) {
          if (order.paymentDocuments[key]?.id === docId) return order.paymentDocuments[key];
        }
      }
    }
    return undefined;
  }

  public deleteOrder(id: string): boolean {
    const prevLen = this.data.orders.length;
    this.data.orders = this.data.orders.filter(o => o.id !== id && o.orderId !== id);
    if (this.data.orders.length !== prevLen) {
      this.saveData();

      if (pool && pgConnected) {
        pool.query('DELETE FROM anvi_orders WHERE id = $1', [id])
          .catch(err => console.error('[DB] Postgres delete order error:', err));
      }

      return true;
    }
    return false;
  }

  public clearAllData(): void {
    this.data.users = [];
    this.data.orders = [];
    this.data.farmerListings = [];
    this.data.containers = {};
    this.saveData();
    if (pool && pgConnected) {
      pool.query('DELETE FROM anvi_orders').catch(err => console.error('[DB] clear orders error:', err));
      pool.query('DELETE FROM anvi_farmer_listings').catch(err => console.error('[DB] clear listings error:', err));
      pool.query('DELETE FROM anvi_mobile_users').catch(err => console.error('[DB] clear users error:', err));
    }
  }

  // --- CONTAINER TRACKINGS ---
  public getContainers(): Record<string, ContainerTracking> {
    return this.data.containers;
  }

  public getContainerById(id: string): ContainerTracking | undefined {
    return this.data.containers[id.toUpperCase()];
  }

  // --- ADMIN STATS ---
  public getStats(): AdminMobileStats {
    const buyers = this.data.users.filter(u => u.role === 'buyer');
    const farmers = this.data.users.filter(u => u.role === 'farmer');
    return {
      totalMobileUsers: this.data.users.length,
      buyersCount: buyers.length,
      farmersCount: farmers.length,
      activeUsers: this.data.users.filter(u => u.status === 'ACTIVE').length,
      suspendedUsers: this.data.users.filter(u => u.status === 'SUSPENDED').length,
      totalOrders: this.data.orders.length,
      activeShipmentsTracked: Object.keys(this.data.containers).length
    };
  }

  // --- DATABASE HEALTH & STATUS ---
  public getDatabaseStatus() {
    return {
      type: pool ? (pgConnected ? 'PostgreSQL' : 'PostgreSQL (Connecting...)') : 'Local JSON Store',
      connected: pgConnected || !pool,
      isPostgresActive: pgConnected,
      urlConfigured: Boolean(process.env.DATABASE_URL),
      totalUsers: this.data.users.length,
      totalFarmerListings: this.data.farmerListings.length,
      totalOrders: this.data.orders.length
    };
  }
}

export const db = new DatabaseService();
