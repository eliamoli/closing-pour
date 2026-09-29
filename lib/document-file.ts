import {parseInventoryRows} from './inventory-template';
import type {ExtractedDocument} from './documents';
import ExcelJS from 'exceljs';
import {ApiError} from './server';
export async function parseDocumentFile(bytes:Buffer,filename:string){
if(bytes.length<1||bytes.length>4000000)throw new ApiError(413,'Use a file under 4 MB');
let mime:string;let text:string|undefined;let inventory:ExtractedDocument|undefined;
 if(bytes.subarray(0,5).toString()==='%PDF-')mime='application/pdf';else if(bytes[0]===255&&bytes[1]===216)mime='image/jpeg';else if(bytes.subarray(1,4).toString()==='PNG')mime='image/png';else if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')mime='image/webp';else if(filename.toLowerCase().endsWith('.csv')){mime='text/csv';text=bytes.toString('utf8');}else if(filename.toLowerCase().endsWith('.xlsx')&&bytes.subarray(0,2).toString()==='PK'){
 mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
 // Reject oversized ZIP members before decompression to bound spreadsheet memory.
 let expanded=0,entries=0;for(let i=0;i+46<bytes.length;i++){if(bytes.readUInt32LE(i)===0x02014b50){expanded+=bytes.readUInt32LE(i+24);entries++;if(expanded>20000000||entries>2000)throw new ApiError(413,'Spreadsheet is too large when expanded');}}
 const book=new ExcelJS.Workbook();await book.xlsx.load(bytes as unknown as Parameters<typeof book.xlsx.load>[0]);const mapped:ExtractedDocument[]=[];let allMapped=true;const rows:string[]=[];for(const sheet of book.worksheets){if(sheet.rowCount>2000||sheet.columnCount>50)throw new ApiError(413,'Use at most 2,000 rows and 50 columns per sheet');rows.push(`Sheet: ${sheet.name}`);const cells:string[][]=[];sheet.eachRow(r=>{rows.push(JSON.stringify((r.values as ExcelJS.CellValue[]).slice(1)));cells.push(Array.from({length:sheet.columnCount},(_,i)=>{const cell=r.getCell(i+1);return cell.type===ExcelJS.ValueType.Formula&&cell.result===undefined?'Formula without cached result':cell.text;}));});if(cells.length){const parsed=parseInventoryRows(cells);if(parsed)mapped.push(parsed);else allMapped=false;}}text=rows.join('\n');if(allMapped&&mapped.length){inventory={supplier:null,invoice_number:null,invoice_date:null,warnings:mapped.flatMap(x=>x.warnings),lines:mapped.flatMap(x=>x.lines)};if(inventory.lines.length>500)throw new ApiError(413,'Use at most 500 product rows per import');}
 }else throw new ApiError(415,'Supported files: PDF, JPEG, PNG, WebP, CSV, Excel .xlsx');
 if(text&&text.length>120000)throw new ApiError(413,'Split this document into smaller files (120,000 text characters maximum)');
return {mime,text,inventory};
}
