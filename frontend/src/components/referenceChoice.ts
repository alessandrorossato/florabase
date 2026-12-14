export interface ReferenceChoice {
  id: string;
  label: string;
  scientificName?: string;
  description?: string;
  searchTerms?: readonly string[];
  retired?: boolean;
  inactiveLabel?: string;
}
