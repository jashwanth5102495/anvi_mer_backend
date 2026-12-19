export interface Commodity {
  id: string;
  name: string;
  category: 'rice' | 'chilly' | 'fruits' | 'makhana' | 'grapes' | 'marine';
  origin: string;
  moq: string;
  packaging: string;
  specifications: Record<string, string>;
  image: string;
  inStock: boolean;
  transitPorts: string[];
  price?: string;
}

export interface ContainerTracking {
  containerId: string;
  commodity: string;
  volume: string;
  pol: string; // Port of Loading (e.g. Mundra Port, India)
  pod: string; // Port of Discharge (e.g. Jebel Ali, Dubai)
  status: 'Gate-in' | 'Customs Cleared' | 'Vessel Loaded' | 'In Transit' | 'Discharged';
  vesselName: string;
  eta: string;
  progressPercent: number;
  coordinates: {
    lat: number;
    lng: number;
  };
  lastUpdated: string;
}

export interface DocumentFile {
  id: string;
  label: string;
  fileName: string;
  mimeType: string;
  size: number;
  data: string; // base64 encoded file bytes (empty when stored in MinIO)
  storageKey?: string; // MinIO object key when stored in MinIO
  uploadedAt: string;
}

export interface OrderRequest {
  id: string;
  orderId?: string;
  buyerId?: string;
  commodityId?: string;
  commodityName?: string;
  items?: Array<{
    id?: string;
    name: string;
    price?: string | number;
    variety?: string;
    quantity?: number;
    moq?: string;
    image?: string;
  }>;
  orderType?: 'bulk' | 'sample';
  volume?: string;
  bagSize?: string;
  destinationPort?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  companyName?: string;
  totalAmount?: number | string;
  shippingFee?: number | string;
  paymentMethod?: string;
  assignedContainer?: string;
  userRole?: 'buyer' | 'farmer';
  notes?: string;
  // Buyer order compliance details
  consigneeName?: string;
  consigneeAddress?: string;
  consigneePhone?: string;
  consigneeEmail?: string;
  notifyParty?: string;
  warehouseAddress?: string;
  paymentTerms?: string;
  incoterms?: string;
  demurrageTerms?: string;
  jurisdiction?: string;
  destinationAddress?: string;
  deliveryContact?: string;
  buyerNotes?: string;
  documents?: Record<string, DocumentFile>;
  paymentStatus?: 'PENDING' | 'SUBMITTED' | 'VERIFIED';
  paymentDocuments?: Record<string, DocumentFile>;
  paymentReference?: string;
  paymentSubmittedAt?: string;
  paymentVerifiedAt?: string;
  confirmedAt?: string;
  rejectionReason?: string;
  stageIndex?: number;
  status: 'PENDING_REVIEW' | 'PROFORMA_ISSUED' | 'CONFIRMED' | 'DISPATCHED' | 'CANCELLED' | string;
  createdAt: string;
}

export interface MobileAppUser {
  id: string;
  userId: string; // Login username / ID set by Admin
  password: string; // Password provisioned by Admin
  role: 'buyer' | 'farmer'; // Role explicitly selected by Admin
  companyName: string; // Firm / Company name for buyer, or Farm / FPO name for farmer
  contactName: string;
  email: string;
  phone: string;
  destinationPort: string; // Destination Port for buyer, or Mandi Hub for farmer
  mandiLocation?: string; // Specific APMC Mandi for farmers
  country?: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING_APPROVAL' | 'REJECTED';
  verificationStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'UNVERIFIED';
  verificationReason?: string;
  registrationSource?: 'ADMIN' | 'SELF' | 'OTP' | 'GOOGLE';
  googleId?: string;
  documents?: Record<string, DocumentFile>;
  approvedAt?: string;
  assignedContainer?: string;
  allocatedCommodities?: string[];
  createdAt: string;
  lastLoginAt?: string;
}

export interface FarmerListing {
  id: string;
  farmerId: string;
  farmerName: string;
  farmLocation: string;
  mandiHub: string;
  cropName: string;
  variety: string;
  category: string;
  askingPrice: string;
  askingPriceUnit: string;
  priceUsd?: string;
  mandiBenchmark: string;
  priceTrend: string;
  lotQuantity: string;
  packaging: string;
  harvestDate: string;
  listingType: 'ready' | 'ready_from';
  readyFromDate?: string;
  moistureOrSpecs: string;
  verifiedGrade: string;
  image: string;
  status: 'Available' | 'Sold' | 'Under Inspection';
  rfqCount: number;
  createdAt: string;
}

export interface SpecialProduct {
  id: string;
  grade: string;
  name: string;
  code: string;
  grainLength: string;
  purity: string;
  moisture: string;
  broken: string;
  description: string;
  image: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminMobileStats {
  totalMobileUsers: number;
  buyersCount: number;
  farmersCount: number;
  activeUsers: number;
  suspendedUsers: number;
  totalOrders: number;
  activeShipmentsTracked: number;
}
