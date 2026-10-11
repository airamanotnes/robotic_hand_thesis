/* Real LeapC -> NDJSON bridge. stdout is data only; diagnostics go to stderr. */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <signal.h>
#include <math.h>
#include "LeapC.h"

static volatile sig_atomic_t running = 1;
static const char *names[5] = {"thumb","index","middle","ring","pinky"};
static void stop(int value) { (void)value; running = 0; }
static void vector_json(LEAP_VECTOR p) { printf("[%.3f,%.3f,%.3f]",p.x,p.y,p.z); }
static float between(const LEAP_BONE *a,const LEAP_BONE *b) {
  float ax=a->next_joint.x-a->prev_joint.x, ay=a->next_joint.y-a->prev_joint.y, az=a->next_joint.z-a->prev_joint.z;
  float bx=b->next_joint.x-b->prev_joint.x, by=b->next_joint.y-b->prev_joint.y, bz=b->next_joint.z-b->prev_joint.z;
  float length=sqrtf(ax*ax+ay*ay+az*az)*sqrtf(bx*bx+by*by+bz*bz);
  if(length < .0001f) return 0;
  float dot=(ax*bx+ay*by+az*bz)/length;
  if(dot>1) dot=1;
  if(dot< -1) dot=-1;
  return acosf(dot)*57.2957795f;
}
static int curl_estimate(const LEAP_DIGIT *digit,int thumb) {
  float bend=0;
  for(int j=thumb?1:0;j<3;j++) bend+=between(&digit->bones[j],&digit->bones[j+1]);
 
  float maximum=thumb?140.0f:220.0f;
  int value=(int)(bend/maximum*100.0f+.5f);
  return value<0?0:(value>100?100:value);
}
static void hand_json(const LEAP_HAND *hand) {
  printf("{\"tracked\":true,\"hand\":\"right\",\"palm\":");vector_json(hand->palm.position);
  printf(",\"wrist\":");vector_json(hand->arm.next_joint);
  printf(",\"curl\":{");
  for(int i=0;i<5;i++) printf("%s\"%s\":%d",i?",":"",names[i],curl_estimate(&hand->digits[i],i==0));
  printf("},\"fingers\":[");
  for(int i=0;i<5;i++) {
    const LEAP_DIGIT *d=&hand->digits[i];
    printf("%s{\"name\":\"%s\",\"points\":[",i?",":"",names[i]);
    vector_json(d->bones[0].prev_joint);
    for(int j=0;j<4;j++) {printf(",");vector_json(d->bones[j].next_joint);}
    printf("],\"widths\":[");
    for(int j=0;j<4;j++) printf("%s%.3f",j?",":"",d->bones[j].width);
    printf("]}");
  }
  printf("]}\n");fflush(stdout);
}
int main(void) {
  LEAP_CONNECTION connection=NULL;
  signal(SIGINT,stop);signal(SIGTERM,stop);
  eLeapRS result=LeapCreateConnection(NULL,&connection);
  if(result!=eLeapRS_Success) {fprintf(stderr,"LeapCreateConnection failed: 0x%x\n",(unsigned)result);return 1;}
  result=LeapOpenConnection(connection);
  if(result!=eLeapRS_Success) {fprintf(stderr,"LeapOpenConnection failed: 0x%x\n",(unsigned)result);LeapDestroyConnection(connection);return 1;}
  fprintf(stderr,"LeapC bridge running. Looking for a RIGHT hand.\n");
  int64_t last_emit=0;
  while(running) {
    LEAP_CONNECTION_MESSAGE message={0};
    result=LeapPollConnection(connection,1000,&message);
    if(result!=eLeapRS_Success) continue;
    if(message.type!=eLeapEventType_Tracking || !message.tracking_event) continue;
    int64_t now=LeapGetNow();
    if(now-last_emit<33333) continue; 
    last_emit=now;
    const LEAP_TRACKING_EVENT *frame=message.tracking_event;
    const LEAP_HAND *right=NULL;
    for(uint32_t i=0;i<frame->nHands;i++) if(frame->pHands[i].type==eLeapHandType_Right) {right=&frame->pHands[i];break;}
    if(right) hand_json(right);
    else {puts("{\"tracked\":false}");fflush(stdout);}
    if(ferror(stdout)) break;
  }
  LeapCloseConnection(connection);LeapDestroyConnection(connection);return 0;
}
