import { z } from 'zod';

export const LatLngSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});
export type LatLng = z.infer<typeof LatLngSchema>;

export const PolygonSchema = z.array(LatLngSchema).min(3);
export type Polygon = z.infer<typeof PolygonSchema>;

export const PolylinePointsSchema = z.array(LatLngSchema).min(2);
export type PolylinePoints = z.infer<typeof PolylinePointsSchema>;

export const EncodedPolylineSchema = z.string().min(1);
export type EncodedPolyline = z.infer<typeof EncodedPolylineSchema>;

export const BoundingBoxSchema = z
  .object({
    minLat: z.number().finite().min(-90).max(90),
    maxLat: z.number().finite().min(-90).max(90),
    minLng: z.number().finite().min(-180).max(180),
    maxLng: z.number().finite().min(-180).max(180),
  })
  .refine((box) => box.minLat <= box.maxLat && box.minLng <= box.maxLng, {
    message: 'BoundingBox min coordinates must not exceed max coordinates',
  });
export type BoundingBox = z.infer<typeof BoundingBoxSchema>;
