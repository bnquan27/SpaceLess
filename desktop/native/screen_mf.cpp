#include <windows.h>
#include <d3d11.h>
#include <d3d10.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mferror.h>
#include <strmif.h>
#include <codecapi.h>
#include <wrl/client.h>
#include <vector>
#include <memory>
#include <stdint.h>

using Microsoft::WRL::ComPtr;
#define CHECK(expr) do { HRESULT hr_ = (expr); if (FAILED(hr_)) return hr_; } while (0)

static HRESULT adapter(ID3D11Device *device, DXGI_ADAPTER_DESC &desc) {
    ComPtr<IDXGIDevice> dxgi;
    ComPtr<IDXGIAdapter> gpu;
    CHECK(device->QueryInterface(IID_PPV_ARGS(&dxgi)));
    CHECK(dxgi->GetAdapter(&gpu));
    return gpu->GetDesc(&desc);
}

extern "C" uint32_t spaceless_vendor(ID3D11Device *device) {
    DXGI_ADAPTER_DESC desc{};
    return SUCCEEDED(adapter(device, desc)) ? desc.VendorId : 0;
}

struct Hardware {
    ComPtr<IMFDXGIDeviceManager> manager;
    ComPtr<IMFTransform> transform;
    ComPtr<ICodecAPI> codec;
    ComPtr<IMFMediaEventGenerator> events;
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<ID3D11DeviceContext> context;
    MFT_OUTPUT_STREAM_INFO info{};
    std::vector<BYTE> bytes;
    UINT32 credits = 0;
    UINT32 fps = 0;

    bool timer = false;

    ~Hardware() {
        if (timer) timeEndPeriod(1);
        if (transform) {
            transform->ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
            transform->ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0);
            MFShutdownObject(transform.Get());
        }
    }

    HRESULT setting(const GUID &id, ULONG value, bool boolean = false) {
        VARIANT v{};
        if (boolean) {
            v.vt = VT_BOOL;
            v.boolVal = value ? VARIANT_TRUE : VARIANT_FALSE;
        } else {
            v.vt = VT_UI4;
            v.ulVal = value;
        }
        return codec->SetValue(&id, &v);
    }

    HRESULT media(bool output, UINT32 width, UINT32 height, UINT32 bitrate) {
        ComPtr<IMFMediaType> type;
        CHECK(MFCreateMediaType(&type));
        CHECK(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
        CHECK(type->SetGUID(MF_MT_SUBTYPE, output ? MFVideoFormat_H264 : MFVideoFormat_NV12));
        CHECK(MFSetAttributeSize(type.Get(), MF_MT_FRAME_SIZE, width, height));
        CHECK(MFSetAttributeRatio(type.Get(), MF_MT_FRAME_RATE, fps, 1));
        CHECK(MFSetAttributeRatio(type.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1));
        CHECK(type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive));
        if (output) {
            CHECK(type->SetUINT32(MF_MT_AVG_BITRATE, bitrate));
            CHECK(type->SetUINT32(MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_Base));
            return transform->SetOutputType(0, type.Get(), 0);
        }
        return transform->SetInputType(0, type.Get(), 0);
    }

    HRESULT open(IMFActivate *activation, ID3D11Device *device, ID3D11Texture2D *input,
                 UINT32 width, UINT32 height, UINT32 rate, UINT32 bitrate) {
        fps = rate;
        texture = input;
        device->GetImmediateContext(&context);
        ComPtr<ID3D10Multithread> guard;
        CHECK(device->QueryInterface(IID_PPV_ARGS(&guard)));
        guard->SetMultithreadProtected(TRUE);
        UINT token;
        CHECK(MFCreateDXGIDeviceManager(&token, &manager));
        CHECK(manager->ResetDevice(device, token));
        CHECK(activation->ActivateObject(IID_PPV_ARGS(&transform)));
        ComPtr<IMFAttributes> attributes;
        CHECK(transform->GetAttributes(&attributes));
        CHECK(attributes->SetUINT32(MF_TRANSFORM_ASYNC_UNLOCK, TRUE));
        CHECK(transform.As(&events));
        CHECK(transform.As(&codec));
        CHECK(transform->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, reinterpret_cast<ULONG_PTR>(manager.Get())));
        setting(CODECAPI_AVLowLatencyMode, TRUE, true);
        setting(CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_CBR);
        setting(CODECAPI_AVEncMPVDefaultBPictureCount, 0);
        setting(CODECAPI_AVEncMPVGOPSize, fps * 2);
        CHECK(media(true, width, height, bitrate));
        CHECK(media(false, width, height, bitrate));
        CHECK(transform->GetOutputStreamInfo(0, &info));
        CHECK(transform->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0));
        timer = timeBeginPeriod(1) == TIMERR_NOERROR;
        return transform->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0);
    }

    HRESULT submit(uint64_t timestamp, bool force) {
        ComPtr<ID3D11Device> device;
        texture->GetDevice(&device);
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        ComPtr<ID3D11Texture2D> copy;
        CHECK(device->CreateTexture2D(&desc, nullptr, &copy));
        context->CopyResource(copy.Get(), texture.Get());
        ComPtr<IMFMediaBuffer> buffer;
        CHECK(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), copy.Get(), 0, FALSE, &buffer));
        CHECK(buffer->SetCurrentLength(desc.Width * desc.Height * 3 / 2));
        ComPtr<IMFSample> sample;
        CHECK(MFCreateSample(&sample));
        CHECK(sample->AddBuffer(buffer.Get()));
        CHECK(sample->SetSampleTime(timestamp * 10));
        CHECK(sample->SetSampleDuration(10000000 / fps));
        if (force) setting(CODECAPI_AVEncVideoForceKeyFrame, 1);
        return transform->ProcessInput(0, sample.Get(), 0);
    }

    HRESULT receive(bool &key) {
        MFT_OUTPUT_DATA_BUFFER out{};
        ComPtr<IMFSample> sample;
        if (!(info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES)) {
            CHECK(MFCreateSample(&sample));
            ComPtr<IMFMediaBuffer> buf;
            CHECK(MFCreateAlignedMemoryBuffer(info.cbSize, info.cbAlignment ? info.cbAlignment - 1 : 0, &buf));
            CHECK(sample->AddBuffer(buf.Get()));
            out.pSample = sample.Get();
        }
        DWORD status;
        HRESULT result = transform->ProcessOutput(0, 1, &out, &status);
        if (out.pEvents) out.pEvents->Release();
        if (!sample) sample.Attach(out.pSample);
        CHECK(result);
        if (!sample) return E_FAIL;
        ComPtr<IMFMediaBuffer> buffer;
        CHECK(sample->ConvertToContiguousBuffer(&buffer));
        BYTE *data;
        DWORD length;
        CHECK(buffer->Lock(&data, nullptr, &length));
        bytes.assign(data, data + length);
        buffer->Unlock();
        key = MFGetAttributeUINT32(sample.Get(), MFSampleExtension_CleanPoint, FALSE) != FALSE;
        bool slice = false;
        for (size_t i = 0; i + 3 < bytes.size(); ++i) {
            if (!bytes[i] && !bytes[i+1] && bytes[i+2] == 1) {
                BYTE nal = bytes[i+3] & 31;
                if (nal == 5) key = true;
                if (nal == 1 || nal == 5) slice = true;
            }
        }
        return slice ? S_OK : E_FAIL;
    }

    HRESULT encode(uint64_t timestamp, bool force, bool &key) {
        bool submitted = false;
        auto start = GetTickCount64();
        while (GetTickCount64() - start < 500) {
            if (!submitted && credits) {
                CHECK(submit(timestamp, force));
                --credits;
                submitted = true;
            }
            ComPtr<IMFMediaEvent> event;
            HRESULT hr = events->GetEvent(MF_EVENT_FLAG_NO_WAIT, &event);
            if (hr == MF_E_NO_EVENTS_AVAILABLE) {
                Sleep(1);
                continue;
            }
            CHECK(hr);
            HRESULT status;
            CHECK(event->GetStatus(&status));
            CHECK(status);
            MediaEventType type;
            CHECK(event->GetType(&type));
            if (type == METransformNeedInput) ++credits;
            if (type == METransformHaveOutput && submitted) return receive(key);
            if (type == MEError) return E_FAIL;
        }
        return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
    }
};

static HRESULT create_encoder(ID3D11Device *device, ID3D11Texture2D *texture,
                              UINT32 width, UINT32 height, UINT32 fps, UINT32 bitrate, Hardware **result) {
    DXGI_ADAPTER_DESC desc{};
    CHECK(adapter(device, desc));
    ComPtr<IMFAttributes> attributes;
    CHECK(MFCreateAttributes(&attributes, 1));
    CHECK(attributes->SetBlob(MFT_ENUM_ADAPTER_LUID, reinterpret_cast<BYTE*>(&desc.AdapterLuid), sizeof(LUID)));
    MFT_REGISTER_TYPE_INFO in{MFMediaType_Video, MFVideoFormat_NV12};
    MFT_REGISTER_TYPE_INFO out{MFMediaType_Video, MFVideoFormat_H264};
    IMFActivate **items = nullptr;
    UINT32 count = 0;
    CHECK(MFTEnum2(MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER,
                   &in, &out, attributes.Get(), &items, &count));
    HRESULT hr = MF_E_TOPO_CODEC_NOT_FOUND;
    for (UINT32 i = 0; i < count; ++i) {
        if (!*result) {
            std::unique_ptr<Hardware> encoder(new Hardware);
            hr = encoder->open(items[i], device, texture, width, height, fps, bitrate);
            if (SUCCEEDED(hr)) *result = encoder.release();
        }
        items[i]->Release();
    }
    CoTaskMemFree(items);
    return hr;
}

extern "C" HRESULT spaceless_mf_open(ID3D11Device *device, ID3D11Texture2D *texture,
    UINT32 width, UINT32 height, UINT32 fps, UINT32 bitrate, Hardware **result) {
    *result = nullptr;
    CHECK(MFStartup(MF_VERSION, MFSTARTUP_LITE));
    HRESULT hr = create_encoder(device, texture, width, height, fps, bitrate, result);
    if (FAILED(hr)) MFShutdown();
    return hr;
}

extern "C" HRESULT spaceless_mf_rate(Hardware *encoder, UINT32, UINT32 bitrate) {
    return encoder->setting(CODECAPI_AVEncCommonMeanBitRate, bitrate);
}

extern "C" HRESULT spaceless_mf_encode(Hardware *encoder, uint64_t timestamp, bool force,
                                      const BYTE **data, UINT32 *length, bool *key) {
    CHECK(encoder->encode(timestamp, force, *key));
    *data = encoder->bytes.data();
    *length = static_cast<UINT32>(encoder->bytes.size());
    return S_OK;
}

extern "C" void spaceless_mf_close(Hardware *encoder) {
    delete encoder;
    MFShutdown();
}
