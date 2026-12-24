import type { GearItem } from '../types/packing';
import cameraCaseImg from '../assets/images/item_camera_case_1798071039157.jpg';
import cubeMediumImg from '../assets/images/item_cube_medium_1798071018510.jpg';
import cubeSmallImg from '../assets/images/item_cube_small_1798071018626.jpg';
import doppKitImg from '../assets/images/item_dopp_kit_1798071018125.jpg';
import headphonesCaseImg from '../assets/images/item_headphones_case_1798071060049.jpg';
import laptopClosedImg from '../assets/images/item_laptop_closed_1798071078304.jpg';
import lensCaseImg from '../assets/images/item_lens_case_1798071061156.jpg';
import notebookA5Img from '../assets/images/item_notebook_a5_1798071040277.jpg';
import passportWalletImg from '../assets/images/item_passport_wallet_1798071061210.jpg';
import rainJacketImg from '../assets/images/item_rain_jacket_1798071019044.jpg';
import sneakersImg from '../assets/images/item_sneakers_1798071018573.jpg';
import sunglassesCaseImg from '../assets/images/item_sunglasses_case_1798071059870.jpg';
import tablet11Img from '../assets/images/item_tablet_11_1798071040034.jpg';
import techPouchImg from '../assets/images/item_tech_pouch_1798071039992.jpg';
import waterBottleImg from '../assets/images/item_water_bottle_1798071058504.jpg';

const EXACT_ID_MAP: Record<string, string> = {
  'cube-medium': cubeMediumImg,
  'cube-small': cubeSmallImg,
  sneakers: sneakersImg,
  'dopp-kit': doppKitImg,
  'rain-jacket': rainJacketImg,
  'camera-pouch': cameraCaseImg,
  'laptop-14': laptopClosedImg,
  'tablet-11': tablet11Img,
  'tech-pouch': techPouchImg,
  'notebook-a5': notebookA5Img,
  sunglasses: sunglassesCaseImg,
  'passport-wallet': passportWalletImg,
  'water-bottle': waterBottleImg,
  // Trip template items
  'tpl-wk-cube': cubeMediumImg,
  'tpl-wk-jacket': rainJacketImg,
  'tpl-wk-shoes': sneakersImg,
  'tpl-wk-dopp': doppKitImg,
  'tpl-wk-bottle': waterBottleImg,
  'tpl-wk-passport': passportWalletImg,
  'tpl-wk-charger': techPouchImg,
  'tpl-wkc-laptop': laptopClosedImg,
  'tpl-wkc-tablet': tablet11Img,
  'tpl-wkc-headphones': headphonesCaseImg,
  'tpl-wkc-tech': techPouchImg,
  'tpl-wkc-notebook': notebookA5Img,
  'tpl-wkc-bottle': waterBottleImg,
  'tpl-ph-body': cameraCaseImg,
  'tpl-ph-lens': lensCaseImg,
  'tpl-ph-prime': lensCaseImg,
  'tpl-ph-power': techPouchImg,
  'tpl-ph-rain': rainJacketImg,
  'tpl-ph-bottle': waterBottleImg,
  'tpl-wc-cube-lg': cubeMediumImg,
  'tpl-wc-undergarments': cubeSmallImg,
  'tpl-wc-shoes': sneakersImg,
  'tpl-wc-dopp': doppKitImg,
  'tpl-wc-laptop': laptopClosedImg,
  'tpl-wc-adapter': techPouchImg,
};

/**
 * Resolves a realistic studio product image for any GearItem.
 * Priority: user-uploaded photoUrl -> exact preset/template ID -> keyword/category match.
 */
export function resolveItemImage(item: GearItem): string | null {
  if (item.photoUrl) return item.photoUrl;
  const exact = EXACT_ID_MAP[item.id];
  if (exact) return exact;

  const text = `${item.name} ${item.notes ?? ''}`.toLowerCase();
  if (/bottle|flask|tumbler|water|hydro/.test(text)) return waterBottleImg;
  if (/laptop|macbook|ultrabook|notebook pc/.test(text)) return laptopClosedImg;
  if (/tablet|ipad|folio|kindle|e-?reader/.test(text)) return tablet11Img;
  if (/headphone|earbud|audio/.test(text)) return headphonesCaseImg;
  if (/lens|prime|telephoto|zoom/.test(text)) return lensCaseImg;
  if (/camera|mirrorless|dslr/.test(text)) return cameraCaseImg;
  if (/sneaker|shoe|boot|runner|sandal|footwear/.test(text)) return sneakersImg;
  if (/dopp|toil|wash|hygiene|med/.test(text)) return doppKitImg;
  if (/jacket|shell|coat|windbreaker|rain|hoodie|fleece|sweater/.test(text)) return rainJacketImg;
  if (/sunglass|eyeglass|glasses|shade/.test(text)) return sunglassesCaseImg;
  if (/passport|wallet|card holder|visa|id /.test(text)) return passportWalletImg;
  if (/notebook|journal|sketchbook|diary|planner|book/.test(text)) return notebookA5Img;
  if (/charg|cable|adapter|power|battery|usb|tech|sd /.test(text)) return techPouchImg;
  if (/underwear|sock|tee|small.*cube/.test(text)) return cubeSmallImg;
  if (/cube|shirt|trouser|pants|clothes|garment/.test(text)) return cubeMediumImg;

  // Clean category fallback so items still look real-world in the studio
  switch (item.category) {
    case 'liquids':
      return waterBottleImg;
    case 'footwear':
      return sneakersImg;
    case 'toiletries':
      return doppKitImg;
    case 'camera':
      return cameraCaseImg;
    case 'electronics':
      return item.shape === 'flat' ? laptopClosedImg : techPouchImg;
    case 'documents':
      return item.width <= 13 ? passportWalletImg : notebookA5Img;
    case 'accessories':
      return sunglassesCaseImg;
    case 'apparel':
      return item.shape === 'capsule' ? rainJacketImg : cubeMediumImg;
    default:
      return null;
  }
}
