export type CalibrationSnapshot={
 snapshot_version:number;basis:'shared_profile'|'local_calibration'|'catalog_tare'|'uncalibrated';source:string;approximate:true;
 profile_id:string|null;profile_version:number|null;packaging_key:string|null;confidence:number|null;tolerance_g:number|null;sample_count:number|null;calibrated_at:string|null;local_version?:string|null;
 status:'estimated'|'tare_only'|'gross_only'|'out_of_range'|'adjusted_gross_only';nominal_volume_ml:number|null;tare_weight_g:number|null;full_liquid_weight_g:number|null;full_gross_weight_g:number|null;
 liquid_weight_g:number|null;volume_ml:number|null;fraction_remaining:number|null;
 product_snapshot:{name:string;brand:string|null;size_ml:number|null;barcode:string|null};
};
export function calibrationLabel(snapshot:CalibrationSnapshot|null|undefined){
 if(!snapshot)return 'Calibration source not recorded for this earlier reading';
 if(snapshot.status==='out_of_range')return 'Gross weight saved · outside calibration range; liquid volume unavailable';
 if(snapshot.status==='estimated')return snapshot.basis==='shared_profile'?'Approximate volume · verified bottle profile':'Approximate volume · local calibration, tolerance unverified';
 return 'Gross weight saved · calibrated liquid volume unavailable';
}
