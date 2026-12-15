const facilityImageStems = {
  'Riverside Meeting Room': 'meetingRoom',
  'Community Hall': 'communityHall',
  'Training Room': 'trainingRoom',
  'Audio-Visual Equipment': 'audioVisualEquipment',
  'Fitness Equipment': 'fitnessEquipment',
} as const;

export type FacilityImage = { name: string; webp: string; jpeg: string };

export const facilityImages: ReadonlyMap<string, FacilityImage> = new Map(
  Object.entries(facilityImageStems).map(([name, stem]) => [
    name,
    { name, webp: `/images/${stem}.webp`, jpeg: `/images/${stem}.jpg` },
  ]),
);
