export type SectionRecord = {
  id: number;
  label: string;
};

export type ListingRecord = {
  id: number;
  displayName: string;
  have: string;
  wants: string[];
};

export type ListingInput = {
  displayName: string;
  have: string;
  wants: string[];
};

export type RoomRecord = {
  id: number;
  name: string;
  joinCode: string;
  sections: SectionRecord[];
  listings: ListingRecord[];
};

export type SwapDecision = "pending" | "confirmed" | "declined";

export type SwapStatus = "proposed" | "committed" | "declined";

export type SwapMember = {
  listingId: number;
  displayName: string;
  have: string;
  decision: SwapDecision;
  // True when the signed-in member posted this listing.
  yours: boolean;
};

export type SwapRecord = {
  id: number;
  status: SwapStatus;
  members: SwapMember[];
};
