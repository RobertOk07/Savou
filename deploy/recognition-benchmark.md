# Refrigerator recognition benchmark

The inputs were 12 published EU energy labels rendered as JPEGs and three Samsung manufacturer energy labels. Expected readings came from the source labels. Oracle Document Understanding processed the images on the Frankfurt production instance. The updated parser was then run against those same OCR lines, so the replay measures interpretation on a fixed set of OCR responses.

| Source | Expected kWh/year | Live baseline | Updated parser replay |
|---|---:|---:|---:|
| [Haier HDPW5620ANPD(UK)](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_1593285.pdf) | 114 | 114 | 114 |
| [Liebherr ICd 5103](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_1773999.pdf) | 182 | 182 | 182 |
| [Liebherr IRd 4521](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_1776684.pdf) | 122 | 122 | 122 |
| [Liebherr CBNsfc 572i](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_1789408.pdf) | 181 | 181 | 181 |
| [Liebherr SRsfd 5230](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_1874556.pdf) | 98 | 98 | 98 |
| [Hisense RB3K330SAIC](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_2084860.pdf) | 165 | 165 | 165 |
| [Liebherr ICBNbi 5153](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_2204279.pdf) | 132 | 132 | 132 |
| [Haier HDPR1618CNPK](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_2285188.pdf) | 172 | 172 | 172 |
| [Hisense RB3N300NECA](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_2475052.pdf) | 108 | 108 | 108 |
| [Bosch KIS77AFE0](https://eprel.ec.europa.eu/labels/refrigeratingappliances/Label_375902.pdf) | 201 | Missing | 201 |
| [Haier HTR5619ENMG](https://eprel.ec.europa.eu/labels/refrigeratingappliances/Label_384088.pdf) | 265 | Missing | 265 |
| [Haier HTW7720ENMB](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_650018.pdf) | 301 | 301 | 301 |
| Samsung RB29FEJNCSS | 252 | 252 | 252 |
| Samsung RB31HER2BSA | 172 | 172 | 172 |
| Samsung RB34K6032SS | 253 | 253 | 253 |

Exact automatic energy extraction rose from 13/15 to 15/15 in replay. There were zero incorrect automatic readings or confirmation requests on the 15 individual labels. The baseline had two missing energy readings. Both older layout misses came from Oracle bounding boxes where the large number overlapped the unit immediately below.

An illustrative older French sample and legacy EU sample returned 274 and 280 kWh/year respectively in replay. Putting both in one image returned both readings for confirmation. These cases are outside the 15 manufacturer-label denominator. The previously reported 110 kWh reading could not be reproduced on the available image.

Noise matched the independent printed values on all 12 EU register labels. The five legacy-format labels returned both compartment volumes. On the modern labels the regulation identifier was missing from the OCR text, so compartment order was left unclassified. This benchmark has no shelf price tags and provides no accuracy estimate for prices, camera glare or oblique real-store photos.

Public HTTPS baseline latency averaged 3.51 s over the 12 EU register labels (1.92–6.22 s), including upload and OCR. The label images were clear digital renders. No new contrast or sharpening preprocessing was added.

## Production verification

The updated backend was deployed to the existing Frankfurt VM on 29 November 2026. Public HTTPS returned a genuine Oracle request ID on five verification scans. The updated results were 201 and 265 kWh/year on the two previously missed manufacturer labels, 274 and 280 kWh/year on the individual example labels, and confirmation required on the combined image. The local FastAPI port had no listener. The app's default CEB assumptions converted the individual examples to Rs 184.27 and Rs 188.30 per month. The ambiguous response yielded no estimate.

The five production requests averaged 2.94 s end to end (2.30–3.87 s). The combined image exercised both the English default and the French retry and took 3.87 s. Oracle also accepted an explicit `fr` request for the older single-label example and returned text, but that pass alone did not resolve its annual figure. The default pass plus the French table layout rule resolved it. These results establish multilingual label handling on this set and leave French retry accuracy on degraded store photos open.
