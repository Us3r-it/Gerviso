"""Allegati raster: controlli di formato e dimensioni, senza decoder esterno."""
import base64
import math
import struct
import zlib
from pathlib import Path
from .documents import DocumentError

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 16_000_000
MAX_SIDE = 4096
MAX_REQUEST_BYTES = 20 * 1024 * 1024
MAX_IMAGES = 5
EXTENSIONS = {'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}


def _dimensions(data, mime):
    if mime == 'image/png':
        if data[:16] != b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' or len(data)<45 or data[-12:] != b'\x00\x00\x00\x00IEND\xaeB`\x82': raise ValueError()
        w,h=struct.unpack('>II',data[16:24]); i=8; seen_idat=False; ended=False
        while i<len(data):
            if i+12>len(data): raise ValueError()
            size=int.from_bytes(data[i:i+4],'big'); end=i+size+12; kind=data[i+4:i+8]
            if end>len(data) or zlib.crc32(data[i+4:end-4])!=int.from_bytes(data[end-4:end],'big'): raise ValueError()
            if kind==b'IHDR' and i!=8 or kind==b'acTL': raise ValueError()
            if kind==b'IDAT': seen_idat=True
            if kind==b'IEND':
                if size or end!=len(data): raise ValueError()
                ended=True
            i=end
        if not (seen_idat and ended): raise ValueError()
        return w,h
    if mime == 'image/jpeg':
        if data[:2]!=b'\xff\xd8' or data[-2:]!=b'\xff\xd9': raise ValueError()
        i=2
        while i<len(data)-4:
            if data[i]!=255: raise ValueError()
            while i<len(data) and data[i]==255: i+=1
            marker=data[i]; i+=1
            if marker in (0xDA,0xD9): break
            if marker==1 or 0xD0<=marker<=0xD7: continue
            size=int.from_bytes(data[i:i+2],'big')
            if size<2 or i+size>len(data): raise ValueError()
            if marker in (0xC0,0xC1,0xC2) and size>=8:
                h,w=struct.unpack('>HH',data[i+3:i+7]); return w,h
            i+=size
        raise ValueError()
    if mime=='image/webp':
        if len(data)<30 or data[:4]!=b'RIFF' or data[8:12]!=b'WEBP' or int.from_bytes(data[4:8],'little')+8!=len(data): raise ValueError()
        kind=data[12:16]; d=data[20:]; size=int.from_bytes(data[16:20],'little')
        if size>len(d): raise ValueError()
        if kind==b'VP8X' and size>=10:
            if d[0]&2: raise ValueError()
            return 1+int.from_bytes(d[4:7],'little'),1+int.from_bytes(d[7:10],'little')
        if kind==b'VP8L' and size>=5 and d[0]==0x2f:
            bits=int.from_bytes(d[1:5],'little'); return (bits&0x3fff)+1,((bits>>14)&0x3fff)+1
        if kind==b'VP8 ' and size>=10 and d[3:6]==b'\x9d\x01\x2a':
            w,h=struct.unpack('<HH',d[6:10]); return w&0x3fff,h&0x3fff
    raise ValueError()


def extract(name,data):
    name=Path(name).name; mime=EXTENSIONS.get(Path(name).suffix.lower())
    if not mime: raise DocumentError('Formato immagine non supportato.')
    if not 0<len(data)<=MAX_BYTES: raise DocumentError('Immagine vuota o troppo grande (massimo 5 MiB).')
    try: w,h=_dimensions(data,mime)
    except (ValueError,IndexError,struct.error): raise DocumentError('Immagine non valida o formato non corrispondente al nome.') from None
    if not (0<w<=MAX_SIDE and 0<h<=MAX_SIDE and w*h<=MAX_PIXELS): raise DocumentError('Immagine troppo grande: massimo 4096 pixel per lato e 16 megapixel.')
    return dict(name=name,kind='image',pages=[''],image_data=base64.b64encode(data).decode('ascii'),image_mime=mime,image_width=w,image_height=h)


def estimate(d):
    return 256+128*math.ceil(d['image_width']/512)*math.ceil(d['image_height']/512)


def images(message):
    return [d for d in message.get('attachments',[]) if d.get('image_data') and not d.get('excluded')]


def attach(message, out):
    ds=images(message)
    if ds:
        out['images']=[d['image_data'] for d in ds]
        out['_image_tokens']=sum(estimate(d) for d in ds)
    return out


def fits(items):
    data=[s for m in items for s in m.get('images',[])]
    return len(data)<=MAX_IMAGES and sum(len(s)*3//4 for s in data)<=MAX_REQUEST_BYTES


def clean(items):
    return [{k:v for k,v in m.items() if k!='_image_tokens'} for m in items]
