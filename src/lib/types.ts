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

export type SwapMember = {
  listingId: number;
  displayName: string;
  have: string;
};

export type SwapRecord = {
  id: number;
  status: "proposed";
  members: SwapMember[];
};
