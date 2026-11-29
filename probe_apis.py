"""Small read-only API probe. API key is read from the environment, never saved."""
import json
import os
import urllib.parse
import urllib.request
from pathlib import Path
from urllib.error import HTTPError, URLError


def fetch(label, url, headers, form=None):
    request = urllib.request.Request(
        url,
        headers=headers,
        data=urllib.parse.urlencode(form).encode() if form is not None else None,
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            payload = json.load(response)
        directory = Path('probe-results')
        directory.mkdir(exist_ok=True)
        (directory / f'{label}.json').write_text(
            json.dumps(payload, ensure_ascii=False, indent=2)
        )
        print(label, json.dumps({
            'metadata': payload.get('metadata'),
            'total': payload.get('total'),
            'returned': len(payload.get('products', payload.get('result', []))),
        }))
        return payload
    except (HTTPError, URLError, ValueError) as error:
        print(label, type(error).__name__, str(error))
        return None


if __name__ == '__main__':
    key = os.environ.get('SYSTEMBOLAGET_API_KEY')
    if key:
        query = urllib.parse.urlencode({
            'page': 1, 'size': 30, 'categoryLevel1': 'Vin',
            'storeId': '0165', 'isInStoreAssortmentSearch': 'true',
        })
        fetch('systembolaget-store-0165-page-1',
              'https://api-extern.systembolaget.se/sb-api-ecommerce/v2/productsearch/search?' + query,
              {'Ocp-Apim-Subscription-Key': key, 'Accept': 'application/json'})
    form = {
        'query': '20320', 'category': '', 'country': '', 'year': '',
        'grapeType': '', 'sortOrder': 'Price asc', 'region': '',
        'importer': '', 'producer': '', 'wineBottleActivityName': '',
        'wineBottleActivityType': '', 'wineBottleActivityPublished': '',
        'isTypical': 'false', 'canBeStored': 'false', 'pointsMin': '0',
        'pointsMax': '', 'priceMin': '0', 'priceMax': '',
        'pageIndex': '0', 'pageSize': '10', 'isAdvancedSearch': 'true',
    }
    endpoint = 'https://www.munskankarna.se/umbraco/surface/winesearch/listwinebottles/'
    headers = {'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
               'X-Requested-With': 'XMLHttpRequest'}
    result = fetch('vinlocus-article-20320', endpoint, headers, form)
    if result:
        for wine in result.get('result', []):
            print(json.dumps({k: wine.get(k) for k in (
                'wineBottleName', 'wineBottleExternalLink', 'wineBottleYearName',
                'wineBottleRatePoints')}, ensure_ascii=False))
    form['query'] = ''
    fetch('vinlocus-unfiltered-page-0', endpoint, headers, form)
