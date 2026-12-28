import type { StoredRow } from "./transaction-provider.ts";

// Plaid personal finance categories, v1 and v2, as default category system keys.
const under = (primary: string, map: Record<string, string>) =>
  Object.fromEntries(Object.entries(map).flatMap(([key, names]) => names.split(" ").map((name) => [`${primary}_${name}`, key])));

export const detailedKeys: Record<string, string> = {
  ...under("INCOME", {
    paychecks: "SALARY WAGES MILITARY", business_income: "CONTRACTOR GIG_ECONOMY", dividends: "DIVIDENDS", interest: "INTEREST_EARNED",
    reimbursements: "TAX_REFUND", other_income: "CHILD_SUPPORT LONG_TERM_DISABILITY RENTAL RETIREMENT_PENSION UNEMPLOYMENT OTHER OTHER_INCOME",
  }),
  ...under("LOAN_DISBURSEMENTS", { transfer: "AUTO CASH_ADVANCES EWA MORTGAGE PERSONAL STUDENT OTHER_DISBURSEMENT" }),
  // Paying back an advance moves money that arrived as a transfer, so it is one too.
  ...under("LOAN_PAYMENTS", {
    loan_repayment: "BNPL PERSONAL_LOAN_PAYMENT OTHER_PAYMENT", auto_payment: "CAR_PAYMENT", transfer: "CASH_ADVANCES EWA",
    credit_card_payment: "CREDIT_CARD_PAYMENT", mortgage: "MORTGAGE_PAYMENT", student_loans: "STUDENT_LOAN_PAYMENT",
  }),
  ...under("TRANSFER_IN", { transfer: "ACCOUNT_TRANSFER CASH_ADVANCES_AND_LOANS DEPOSIT INVESTMENT_AND_RETIREMENT_FUNDS SAVINGS TRANSFER_IN_FROM_APPS WIRE OTHER_TRANSFER_IN" }),
  ...under("TRANSFER_OUT", { transfer: "ACCOUNT_TRANSFER CRYPTO INVESTMENT_AND_RETIREMENT_FUNDS SAVINGS TRANSFER_OUT_FROM_APPS WIRE OTHER_TRANSFER_OUT", cash_atm: "WITHDRAWAL" }),
  ...under("BANK_FEES", { fees: "ATM_FEES INSUFFICIENT_FUNDS INTEREST_CHARGE FOREIGN_TRANSACTION_FEES OVERDRAFT_FEES LATE_FEES CASH_ADVANCE OTHER_BANK_FEES" }),
  ...under("ENTERTAINMENT", { entertainment: "CASINOS_AND_GAMBLING MUSIC_AND_AUDIO SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS TV_AND_MOVIES VIDEO_GAMES OTHER_ENTERTAINMENT" }),
  ...under("FOOD_AND_DRINK", { restaurants: "BEER_WINE_AND_LIQUOR FAST_FOOD RESTAURANT VENDING_MACHINES OTHER_FOOD_AND_DRINK", coffee: "COFFEE", groceries: "GROCERIES" }),
  ...under("GENERAL_MERCHANDISE", {
    general_shopping: "BOOKSTORES_AND_NEWSSTANDS CONVENIENCE_STORES DEPARTMENT_STORES DISCOUNT_STORES OFFICE_SUPPLIES ONLINE_MARKETPLACES SPORTING_GOODS SUPERSTORES TOBACCO_AND_VAPE OTHER_GENERAL_MERCHANDISE",
    clothing: "CLOTHING_AND_ACCESSORIES", electronics: "ELECTRONICS", gifts: "GIFTS_AND_NOVELTIES", pets: "PET_SUPPLIES",
  }),
  ...under("HOME_IMPROVEMENT", { furniture: "FURNITURE", home_improvement: "HARDWARE REPAIR_AND_MAINTENANCE SECURITY OTHER_HOME_IMPROVEMENT" }),
  ...under("MEDICAL", { dentist: "DENTAL_CARE", medical: "EYE_CARE NURSING_CARE PHARMACIES_AND_SUPPLEMENTS PRIMARY_CARE OTHER_MEDICAL", pets: "VETERINARY_SERVICES" }),
  ...under("PERSONAL_CARE", { fitness: "GYMS_AND_FITNESS_CENTERS", personal_care: "HAIR_AND_BEAUTY LAUNDRY_AND_DRY_CLEANING OTHER_PERSONAL_CARE" }),
  ...under("GENERAL_SERVICES", {
    legal_services: "ACCOUNTING_AND_FINANCIAL_PLANNING CONSULTING_AND_LEGAL", auto_maintenance: "AUTOMOTIVE", child_care: "CHILDCARE",
    tuition: "EDUCATION", insurance: "INSURANCE", misc: "POSTAGE_AND_SHIPPING STORAGE OTHER_GENERAL_SERVICES",
  }),
  ...under("GOVERNMENT_AND_NON_PROFIT", { charity: "DONATIONS", misc: "GOVERNMENT_DEPARTMENTS_AND_AGENCIES OTHER_GOVERNMENT_AND_NON_PROFIT", taxes: "TAX_PAYMENT" }),
  ...under("TRANSPORTATION", { public_transit: "BIKES_AND_SCOOTERS PUBLIC_TRANSIT OTHER_TRANSPORTATION", fuel: "GAS", parking_tolls: "PARKING TOLLS", taxi: "TAXIS_AND_RIDE_SHARES" }),
  ...under("TRAVEL", { travel: "FLIGHTS LODGING RENTAL_CARS OTHER_TRAVEL" }),
  ...under("RENT_AND_UTILITIES", {
    gas_electric: "GAS_AND_ELECTRICITY", internet_cable: "INTERNET_AND_CABLE", rent: "RENT", garbage: "SEWAGE_AND_WASTE_MANAGEMENT",
    phone: "TELEPHONE", water: "WATER", bills: "OTHER_UTILITIES",
  }),
  OTHER_OTHER: "misc",
};

export const primaryKeys: Record<string, string> = {
  INCOME: "other_income", LOAN_DISBURSEMENTS: "transfer", LOAN_PAYMENTS: "loan_repayment", TRANSFER_IN: "transfer", TRANSFER_OUT: "transfer",
  BANK_FEES: "fees", ENTERTAINMENT: "entertainment", FOOD_AND_DRINK: "restaurants", GENERAL_MERCHANDISE: "general_shopping",
  HOME_IMPROVEMENT: "home_improvement", MEDICAL: "medical", PERSONAL_CARE: "personal_care", GENERAL_SERVICES: "misc",
  GOVERNMENT_AND_NON_PROFIT: "misc", TRANSPORTATION: "auto_transport", TRAVEL: "travel", RENT_AND_UTILITIES: "bills", OTHER: "misc",
};

const incomeKeys = new Set(["paychecks", "business_income", "dividends", "interest", "other_income", "reimbursements"]);
const transferKeys = new Set(["transfer", "credit_card_payment"]);

/** The kind and category a stored Plaid category stands for. `category` is a detailed value, else a primary one. */
export function plaidCategory(category: string | undefined, { accountKind, amountCents }: StoredRow) {
  const primary = category && Object.keys(primaryKeys).find((name) => category === name || category.startsWith(name + "_"));
  let categoryKey = category ? detailedKeys[category] ?? (primary ? primaryKeys[primary] : undefined) : undefined;
  // The loan account's side of a payment would otherwise cancel the spending on the paying account.
  if (categoryKey && accountKind === "loan" && amountCents > 0 && primary === "LOAN_PAYMENTS") categoryKey = "transfer";
  const income = amountCents > 0 && (accountKind === "bank" || accountKind === "investment");
  const kind: "expense" | "income" | "transfer" = !categoryKey ? (income ? "income" : "expense")
    : transferKeys.has(categoryKey) ? "transfer" : incomeKeys.has(categoryKey) ? "income" : "expense";
  return { kind, ...(categoryKey ? { categoryKey } : {}) };
}
